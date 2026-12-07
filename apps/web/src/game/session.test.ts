import type { GameView } from '@quizzer/engine';
import { scenario } from '@quizzer/engine/testing';
import type { Ack, GameJoinResult } from '@quizzer/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSocket } from '../realtime/socket';
import { FakeSocket } from '../realtime/testing';
import { GameSession } from './session';

const GAME_ID = '22222222-2222-4222-8222-222222222222';
const CODE = 'K7QM2X';

function joined(view: GameView, rev = 3): Ack<GameJoinResult> {
  return {
    ok: true,
    data: { gameId: GAME_ID, code: CODE, quizTitle: 'Testquiz', role: view.role, rev, view },
  };
}

let socket: FakeSocket;
let session: GameSession;
const state = () => session.store.getState();

async function settle() {
  await vi.advanceTimersByTimeAsync(0);
}

async function join(view: GameView, rev = 3) {
  session.start();
  socket.take('game:join').resolve(joined(view, rev));
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  socket = new FakeSocket();
  session = new GameSession(socket as unknown as AppSocket, CODE, {
    retryMs: 2000,
    noticeMs: 4000,
  });
});

afterEach(() => {
  session.dispose();
  vi.useRealTimers();
});

describe('GameSession', () => {
  it('joins with the code and keeps the newest view', async () => {
    const game = scenario().join('anna', 'ben');
    session.start();
    expect(state().status).toBe('joining');
    const request = socket.take('game:join');
    expect(request.payload).toEqual({ code: CODE });
    request.resolve(joined(game.playerView('anna')));
    await settle();
    expect(state()).toMatchObject({
      status: 'ready',
      gameId: GAME_ID,
      quizTitle: 'Testquiz',
      role: 'player',
      rev: 3,
    });

    game.start({ turn: 'anna' });
    const running = game.playerView('anna');
    // Older revisions and other games are ignored.
    socket.receive('game:state', { gameId: GAME_ID, rev: 3, view: running });
    socket.receive('game:state', { gameId: 'another-game', rev: 9, view: running });
    expect(state().view?.status).toBe('lobby');
    socket.receive('game:state', { gameId: GAME_ID, rev: 4, view: running });
    expect(state().rev).toBe(4);
    expect(state().view?.status).toBe('running');
  });

  it('retries failed joins and gives up on unknown codes', async () => {
    session.start();
    socket.take('game:join').resolve({ ok: false, code: 'INTERNAL' });
    await settle();
    expect(state().status).toBe('joining');
    expect(socket.has('game:join')).toBe(false);

    await vi.advanceTimersByTimeAsync(2000);
    socket.take('game:join').resolve({ ok: false, code: 'NOT_FOUND' });
    await settle();
    expect(state()).toMatchObject({ status: 'closed', problem: 'NOT_FOUND' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(socket.has('game:join')).toBe(false);
  });

  it('joins a full game as a spectator on request', async () => {
    session.start();
    socket.take('game:join').resolve({ ok: false, code: 'GAME_FULL' });
    await settle();
    expect(state()).toMatchObject({ status: 'closed', problem: 'GAME_FULL' });

    session.watch();
    const request = socket.take('game:join');
    expect(request.payload).toEqual({ code: CODE, as: 'spectator' });
    request.resolve(joined(scenario().join('anna').playerView(null)));
    await settle();
    expect(state()).toMatchObject({ status: 'ready', problem: null, role: 'spectator' });
  });

  it('sends the revision with host commands', async () => {
    await join(scenario().join('anna').hostView(), 5);
    const sent = session.send({ type: 'startGame' });
    expect(state().pending).toBe(1);
    const request = socket.take('game:cmd');
    expect(request.payload).toEqual({ gameId: GAME_ID, rev: 5, cmd: { type: 'startGame' } });
    request.resolve({ ok: true, data: { rev: 6 } });
    expect(await sent).toBe(true);
    expect(state().pending).toBe(0);

    const undone = session.undo();
    const undo = socket.take('game:undo');
    expect(undo.payload).toEqual({ gameId: GAME_ID, rev: 5 });
    undo.resolve({ ok: true, data: { rev: 6 } });
    expect(await undone).toBe(true);
  });

  it('sends player commands without a revision', async () => {
    await join(scenario().join('anna', 'ben').playerView('ben'));
    void session.send({ type: 'buzz', windowId: 1 });
    expect(socket.take('game:cmd').payload).toEqual({
      gameId: GAME_ID,
      cmd: { type: 'buzz', windowId: 1 },
    });
  });

  it('explains refused commands for a while, but not when someone was faster', async () => {
    await join(scenario().join('anna').hostView());
    const stale = session.send({ type: 'startGame' });
    socket.take('game:cmd').resolve({ ok: false, code: 'STALE_REV' });
    expect(await stale).toBe(false);
    expect(state()).toMatchObject({ notice: 'STALE', pending: 0 });
    await vi.advanceTimersByTimeAsync(4000);
    expect(state().notice).toBeNull();

    const late = session.send({ type: 'startGame' });
    socket.take('game:cmd').resolve({ ok: false, code: 'INVALID_PHASE' });
    expect(await late).toBe(false);
    expect(state().notice).toBeNull();

    const failed = session.send({ type: 'startGame' });
    socket.take('game:cmd').reject(new Error('operation has timed out'));
    expect(await failed).toBe(false);
    expect(state().notice).toBe('FAILED');
  });

  it('joins again after a reconnect and trusts the new revision', async () => {
    const game = scenario().join('anna', 'ben');
    await join(game.playerView('anna'), 7);

    socket.disconnect();
    expect(state().connected).toBe(false);
    expect(await session.send({ type: 'buzz', windowId: 1 })).toBe(false);
    expect(socket.has('game:cmd')).toBe(false);

    socket.reconnect();
    expect(state().connected).toBe(true);
    // The server restarted in between: its revision starts lower.
    socket.take('game:join').resolve(joined(game.playerView('anna'), 2));
    await settle();
    expect(state()).toMatchObject({ status: 'ready', rev: 2 });
    socket.receive('game:state', { gameId: GAME_ID, rev: 3, view: game.playerView('anna') });
    expect(state().rev).toBe(3);
  });

  it('drops a join answer that belongs to an older connection', async () => {
    const view = scenario().join('anna').playerView('anna');
    session.start();
    const first = socket.take('game:join');
    socket.disconnect();
    socket.reconnect();
    // Still waiting for the first answer.
    expect(socket.has('game:join')).toBe(false);

    first.resolve(joined(view, 3));
    await settle();
    expect(state().status).toBe('joining');
    socket.take('game:join').resolve(joined(view, 4));
    await settle();
    expect(state()).toMatchObject({ status: 'ready', rev: 4 });
  });

  it('closes when the host removes the player', async () => {
    await join(scenario().join('anna').playerView('anna'));
    socket.receive('game:kicked', { gameId: 'another-game' });
    expect(state().status).toBe('ready');
    socket.receive('game:kicked', { gameId: GAME_ID });
    expect(state()).toMatchObject({ status: 'closed', problem: 'KICKED' });
  });

  it('passes effects on and leaves the game when disposed', async () => {
    const game = scenario().join('anna');
    await join(game.playerView('anna'));
    const listener = vi.fn();
    session.onEffects(listener);
    socket.receive('game:fx', { gameId: GAME_ID, fx: [{ type: 'finale' }] });
    expect(listener).toHaveBeenCalledWith([{ type: 'finale' }]);

    session.dispose();
    expect(socket.emitted).toContainEqual({ event: 'game:leave', payload: { gameId: GAME_ID } });
    socket.receive('game:state', { gameId: GAME_ID, rev: 9, view: game.playerView('anna') });
    expect(state().rev).toBe(3);
  });

  it('closes when the login has ended', async () => {
    session.start();
    socket.take('game:join').resolve({ ok: false, code: 'UNAUTHENTICATED' });
    await settle();
    expect(state()).toMatchObject({ status: 'closed', problem: 'UNAUTHENTICATED' });
  });
});
