import type { GameView } from '@quizzer/engine';
import { createDinopardyTemplate, type GameSummary } from '@quizzer/shared';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { App } from '../src/app';
import type { Database } from '../src/db/client';
import { gamePlayers, games } from '../src/db/schema';
import { createPlayableQuiz, GameClient, openLobby, smallQuiz, storeDoc } from './game-helpers';
import {
  createTestApp,
  devLogin,
  manualGameClock,
  resetTables,
  type TestUser,
  testDatabase,
  testEnv,
} from './helpers';
import { SocketPool } from './sockets';

let database: Database;
beforeAll(() => {
  database = testDatabase();
});
afterAll(() => database.close());

let app: App;
let clock: ReturnType<typeof manualGameClock>;
let anna: TestUser;
let ben: TestUser;
let carl: TestUser;
let dora: TestUser;
let quizId: string;
let game: GameSummary;
const pool = new SocketPool(() => app);

async function startApp() {
  app = await createTestApp(testEnv({ DEV_LOGIN: 'true' }), database, { gameClock: clock });
  await app.listen({ host: '127.0.0.1', port: 0 });
}

beforeEach(async () => {
  await resetTables(database);
  clock = manualGameClock();
  await startApp();
  anna = await devLogin(app, 'Anna');
  ben = await devLogin(app, 'Ben');
  carl = await devLogin(app, 'Carl');
  dora = await devLogin(app, 'Dora');
  quizId = (await createPlayableQuiz(app, database, anna)).id;
  game = await openLobby(app, anna, quizId);
});

afterEach(async () => {
  pool.closeAll();
  await app.close();
});

async function client(user: TestUser): Promise<GameClient> {
  return new GameClient(user, await pool.connect(user));
}

function addCoAuthor(user: TestUser) {
  return app.inject({
    method: 'PUT',
    url: `/api/quizzes/${quizId}/collaborators/${user.id}`,
    headers: { cookie: anna.cookie },
  });
}

async function gameRow() {
  const [row] = await database.db.select().from(games).where(eq(games.id, game.id));
  if (!row) throw new Error('game gone');
  return row;
}

const presenceOf = (view: GameView, user: TestUser) =>
  view.players.find((player) => player.id === user.id)?.presence;

const scores = (view: GameView) =>
  Object.fromEntries(view.contestants.map((contestant) => [contestant.name, contestant.score]));

/** Anna hosts, Ben and Carl (and `others`) play; the game runs and it is Ben's turn. */
async function runningGame(others: TestUser[] = []) {
  const host = await client(anna);
  await host.joined(game.code);
  const players: GameClient[] = [];
  for (const user of [ben, carl, ...others]) {
    const player = await client(user);
    await player.joined(game.code);
    players.push(player);
  }
  await host.until((view) => view.players.length === players.length);
  await host.ok({ type: 'startGame' });
  await host.ok({ type: 'setTurn', contestantId: ben.id });
  for (const player of players) await player.until((view) => view.turn === ben.id);
  const [benClient, carlClient, ...rest] = players as [GameClient, GameClient, ...GameClient[]];
  return { host, ben: benClient, carl: carlClient, others: rest };
}

describe('joining', () => {
  it('makes authors hosts and everyone else players, who can also just watch', async () => {
    const host = await client(anna);
    expect(await host.joined(game.code)).toMatchObject({
      gameId: game.id,
      code: game.code,
      quizTitle: 'Tierisch',
      role: 'host',
    });
    expect(host.hostView.rounds[0]?.categories.map((category) => category.name)).toEqual([
      'Tiere',
      'Farben',
    ]);

    const benClient = await client(ben);
    // Codes are typed in any case, with spaces or dashes.
    expect(
      (await benClient.joined(` ${game.code.slice(0, 3).toLowerCase()}-${game.code.slice(3)}`))
        .role,
    ).toBe('player');
    expect(benClient.playerView).toMatchObject({
      role: 'player',
      status: 'lobby',
      you: { playerId: ben.id, contestantId: ben.id, canBuzz: false },
    });
    expect(benClient.view).not.toHaveProperty('rounds');
    await host.until((view) => presenceOf(view, ben) === 'online');

    const watcher = await client(carl);
    expect((await watcher.joined(game.code, 'spectator')).role).toBe('spectator');
    expect(watcher.playerView).toMatchObject({ role: 'spectator', you: null });
    expect(watcher.view.players.map((player) => player.name)).toEqual(['Ben']);

    await addCoAuthor(dora);
    const coHost = await client(dora);
    expect((await coHost.joined(game.code)).role).toBe('host');
    expect(host.view.players).toHaveLength(1);
  });

  it('refuses unknown codes, malformed requests and commands before joining', async () => {
    const outsider = await client(carl);
    expect(await outsider.join('ZZZZZZ')).toEqual({ ok: false, code: 'NOT_FOUND' });
    expect(await outsider.join('nope!')).toEqual({ ok: false, code: 'INVALID_PAYLOAD' });
    outsider.gameId = game.id;
    expect(await outsider.cmd({ type: 'buzz', windowId: 1 })).toEqual({
      ok: false,
      code: 'FORBIDDEN',
      message: 'Join the game first',
    });
  });

  it('turns players away when the game is full; they can still watch', async () => {
    const eve = await devLogin(app, 'Eve');
    for (const user of [ben, carl, dora]) await (await client(user)).joined(game.code);
    const late = await client(eve);
    expect(await late.join(game.code)).toEqual({ ok: false, code: 'GAME_FULL' });
    expect((await late.joined(game.code, 'spectator')).role).toBe('spectator');
  });

  it('starts with the quiz as it is now, fixed while the lobby was open', async () => {
    const host = await client(anna);
    await host.joined(game.code);
    const benClient = await client(ben);
    await benClient.joined(game.code);
    const fixed = smallQuiz();
    fixed.rounds[0]!.categories[0]!.name = 'Haustiere';
    await storeDoc(database, quizId, fixed);

    await host.until((view) => view.players.length === 1);
    await host.ok({ type: 'startGame' });
    const view = await benClient.until((v) => v.status === 'running');
    expect(view.board.map((category) => category.name)).toEqual(['Haustiere', 'Farben']);
    await expect
      .poll(async () => (await gameRow()).quizSnapshot.rounds[0]?.categories[0]?.name)
      .toBe('Haustiere');
  });

  it('does not start without players or with a quiz that fails the play check', async () => {
    const host = await client(anna);
    await host.joined(game.code);
    expect(await host.cmd({ type: 'startGame' })).toEqual({
      ok: false,
      code: 'NOT_ENOUGH_PLAYERS',
    });
    await (await client(ben)).joined(game.code);
    await host.until((view) => view.players.length === 1);
    await storeDoc(database, quizId, createDinopardyTemplate());
    expect(await host.cmd({ type: 'startGame' })).toEqual({ ok: false, code: 'NOT_PLAYABLE' });
  });
});

describe('playing', () => {
  it('keeps the answer from players until the host reveals it', async () => {
    const { host, ben: benClient, carl: carlClient } = await runningGame();
    await host.ok({ type: 'openTile', questionId: 't1' });
    expect(host.hostView.question).toMatchObject({
      questionId: 't1',
      points: 100,
      by: ben.id,
      answer: { text: 'Hund' },
    });
    const view = await benClient.until((v) => v.question !== null);
    expect(view.question).toMatchObject({
      categoryName: 'Tiere',
      points: 100,
      prompt: { text: 'Bellt' },
      answer: null,
    });
    expect(JSON.stringify([benClient.states, carlClient.states])).not.toContain('Hund');

    await host.ok({ type: 'reveal' });
    await carlClient.until((v) => v.question?.answer?.text === 'Hund');
  });

  it('lets the host watch from a second window (the presentation) without the answers', async () => {
    const { host, ben: benClient } = await runningGame();
    const presentation = await client(anna);
    expect((await presentation.joined(game.code, 'spectator')).role).toBe('spectator');
    expect(presentation.playerView).toMatchObject({ role: 'spectator', you: null });
    expect(presentation.view.players.map((player) => player.name)).toEqual(['Ben', 'Carl']);

    // The host's own window keeps hosting.
    await host.ok({ type: 'openTile', questionId: 't1' });
    expect(host.hostView.question?.answer).toMatchObject({ text: 'Hund' });
    const view = await presentation.until((v) => v.question !== null);
    expect(view.question).toMatchObject({ prompt: { text: 'Bellt' }, answer: null });
    expect(JSON.stringify(presentation.states)).not.toContain('Hund');
    expect(await presentation.cmd({ type: 'reveal' })).toEqual({ ok: false, code: 'FORBIDDEN' });

    // Closing the presentation changes nothing for the game.
    presentation.socket.disconnect();
    await host.ok({ type: 'reveal' });
    await benClient.until((v) => v.question?.answer?.text === 'Hund');
    expect(host.view.players.map((player) => player.name)).toEqual(['Ben', 'Carl']);
  });

  it('tells hosts which players have loaded the clips, without resending unchanged views', async () => {
    const { host, ben: benClient, carl: carlClient } = await runningGame();
    await host.ok({ type: 'openTile', questionId: 't1' });
    const { openedAt } = (await carlClient.until((v) => v.question !== null)).question!;
    await benClient.until((v) => v.question !== null);
    const carlStates = carlClient.states.length;

    await benClient.ok({ type: 'mediaReady', openedAt, slot: 'prompt', ready: true });
    await host.until((v) => v.role === 'host' && v.question?.ready.prompt[0] === ben.id);
    // Carl's view did not change: nothing new was sent to him (the pong comes after any event).
    await carlClient.ping();
    expect(carlClient.states).toHaveLength(carlStates);

    // A report for an earlier opening of the question does not count.
    expect(
      await benClient.cmd({
        type: 'mediaReady',
        openedAt: openedAt - 1,
        slot: 'prompt',
        ready: true,
      }),
    ).toMatchObject({ ok: false, code: 'STALE' });
    // Players see the next real change as usual.
    await host.ok({ type: 'reveal' });
    await carlClient.until((v) => v.question?.answer?.text === 'Hund');
  });

  it('opens the buzzer after a wrong answer and scores the buzzing player', async () => {
    const { host, ben: benClient, carl: carlClient } = await runningGame();
    await host.ok({ type: 'openTile', questionId: 't2' });
    await host.ok({ type: 'judge', correct: false });
    const view = await carlClient.until((v) => v.question?.buzzWindow != null);
    const windowId = view.question!.buzzWindow!.id;
    expect(carlClient.playerView.you?.canBuzz).toBe(true);
    // Ben had his try.
    expect((await benClient.until((v) => v.question?.phase === 'buzz')).role).toBe('player');
    expect(benClient.playerView.you?.canBuzz).toBe(false);
    expect(await benClient.cmd({ type: 'buzz', windowId })).toEqual({
      ok: false,
      code: 'INVALID_PHASE',
    });

    await carlClient.ok({ type: 'buzz', windowId });
    const buzzWon = { type: 'buzzWon', playerId: carl.id, contestantId: carl.id };
    await vi.waitFor(() => {
      expect(host.fx).toContainEqual(buzzWon);
      expect(benClient.fx).toContainEqual(buzzWon);
    });
    await host.until((v) => v.question?.phase === 'taken');
    await host.ok({ type: 'judge', correct: true });

    const after = await benClient.until((v) => v.question === null);
    expect(scores(after)).toEqual({ Ben: -100, Carl: 100 });
    expect(after.board[0]?.tiles[1]).toEqual({ points: 200, used: true });
    expect(after.turn).toBe(carl.id);
  });

  it('lets only the first buzz count', async () => {
    const { host, carl: carlClient, others } = await runningGame([dora]);
    const doraClient = others[0]!;
    await host.ok({ type: 'openTile', questionId: 'f2' });
    await host.ok({ type: 'judge', correct: false });
    const windowId = (await doraClient.until((v) => v.question?.buzzWindow != null)).question!
      .buzzWindow!.id;
    await carlClient.until((v) => v.question?.buzzWindow?.id === windowId);

    const results = await Promise.all([
      carlClient.cmd({ type: 'buzz', windowId }),
      doraClient.cmd({ type: 'buzz', windowId }),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.find((result) => !result.ok)).toEqual({ ok: false, code: 'INVALID_PHASE' });
    const winner = results[0]?.ok ? carl : dora;
    await host.until((v) => v.question?.buzzedBy === winner.id);
    expect(host.fx.filter((effect) => effect.type === 'buzzWon')).toEqual([
      { type: 'buzzWon', playerId: winner.id, contestantId: winner.id },
    ]);
  });

  it('refuses commands from the wrong role and host commands for an outdated state', async () => {
    const { host, ben: benClient } = await runningGame();
    expect(await benClient.cmd({ type: 'openTile', questionId: 't1' })).toEqual({
      ok: false,
      code: 'FORBIDDEN',
    });
    const watcher = await client(dora);
    await watcher.joined(game.code, 'spectator');
    expect(await watcher.cmd({ type: 'buzz', windowId: 1 })).toEqual({
      ok: false,
      code: 'FORBIDDEN',
    });

    expect(await host.cmd({ type: 'openTile', questionId: 't1' }, host.rev - 1)).toEqual({
      ok: false,
      code: 'STALE_REV',
    });
    expect(await host.cmd({ type: 'openTile', questionId: 'nope' })).toEqual({
      ok: false,
      code: 'NOT_FOUND',
    });
    expect(await host.cmd({ type: 'judge', correct: true })).toEqual({
      ok: false,
      code: 'INVALID_PHASE',
    });
    expect(await host.cmd({ type: 'explode' } as never)).toEqual({
      ok: false,
      code: 'INVALID_PAYLOAD',
    });
  });

  it('takes back the last step once, even if two hosts press undo together', async () => {
    const { host, ben: benClient } = await runningGame();
    await addCoAuthor(dora);
    const coHost = await client(dora);
    await coHost.joined(game.code);
    await host.ok({ type: 'openTile', questionId: 't1' });
    await host.ok({ type: 'judge', correct: false });
    await coHost.until((view) => view.role === 'host' && view.undo?.kind === 'judge');
    expect(host.hostView.undo).toEqual({ kind: 'judge', name: 'Ben', correct: false, delta: -50 });

    const rev = host.rev;
    const results = await Promise.all([host.undo(rev), coHost.undo(rev)]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.find((result) => !result.ok)).toEqual({ ok: false, code: 'STALE_REV' });

    const view = await benClient.until((v) => v.question?.phase === 'answer');
    expect(scores(view)).toEqual({ Ben: 0, Carl: 0 });
    expect(host.hostView.undo).toMatchObject({ kind: 'openTile', points: 100 });
    expect(await benClient.undo()).toEqual({ ok: false, code: 'FORBIDDEN' });
  });
});

describe('timers', () => {
  it('ends the question when nobody buzzes in time', async () => {
    const { host, carl: carlClient } = await runningGame();
    await host.ok({ type: 'openTile', questionId: 'f1' });
    await host.ok({ type: 'judge', correct: false });
    await carlClient.until((view) => view.question?.phase === 'buzz');

    clock.advance(9_999);
    await host.ping();
    expect(host.view.question?.phase).toBe('buzz');
    clock.advance(1);
    await host.until((view) => view.question === null);
    expect(host.fx).toContainEqual({ type: 'timeUp', kind: 'buzz' });
    expect(host.view.board[1]?.tiles[0]?.used).toBe(true);
  });

  it('marks the answer time as up and leaves the verdict to the host', async () => {
    const { host, ben: benClient } = await runningGame();
    await host.ok({ type: 'openTile', questionId: 't1' });
    await host.ok({ type: 'startAnswerTimer' });
    expect(host.hostView.question?.answerTimer).toEqual({
      endsAt: clock.now() + 30_000,
      durationMs: 30_000,
      expired: false,
    });
    clock.advance(30_000);
    await benClient.until((view) => view.question?.answerTimer?.expired === true);
    expect(benClient.fx).toContainEqual({ type: 'timeUp', kind: 'answer' });
    expect(host.view.question?.phase).toBe('answer');
  });

  it('tells clients the server time for synchronized countdowns', async () => {
    const watcher = await client(carl);
    clock.advance(1234);
    expect(await watcher.ping(42)).toEqual({ t0: 42, ts: clock.now() });
  });
});

describe('connections', () => {
  it('keeps a player for a grace period after the last tab closed', async () => {
    const { host, ben: benClient } = await runningGame();
    const secondTab = await client(ben);
    await secondTab.joined(game.code);
    secondTab.leave();
    await secondTab.ping();
    await host.ping();
    expect(presenceOf(host.view, ben)).toBe('online');

    benClient.socket.disconnect();
    await host.until((view) => presenceOf(view, ben) === 'reconnecting');
    clock.advance(15_000);
    await host.until((view) => presenceOf(view, ben) === 'away');
    // The turn moves on while Ben is away, and comes back with him.
    expect(host.hostView).toMatchObject({ turn: carl.id, displaced: ben.id });

    const back = await client(ben);
    await back.joined(game.code);
    await host.until((view) => presenceOf(view, ben) === 'online' && view.turn === ben.id);
  });

  it('removes a kicked player for good; they may still watch', async () => {
    const { host, carl: carlClient } = await runningGame();
    await host.ok({ type: 'kick', playerId: carl.id });
    await vi.waitFor(() => expect(carlClient.kicked).toEqual([{ gameId: game.id }]));
    await host.until((view) => view.players.every((player) => player.id !== carl.id));

    const again = await client(carl);
    expect(await again.join(game.code)).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect((await again.joined(game.code, 'spectator')).role).toBe('spectator');
    const seen = carlClient.states.length;
    await host.ok({ type: 'openTile', questionId: 't1' });
    await again.until((view) => view.question !== null);
    expect(carlClient.states).toHaveLength(seen);
  });

  it('continues a game after a restart where it left off', async () => {
    const { host } = await runningGame();
    await host.ok({ type: 'openTile', questionId: 't1' });
    await host.ok({ type: 'judge', correct: true });
    await host.ok({ type: 'adjustScore', contestantId: carl.id, delta: 30 });
    const rev = host.rev;
    pool.closeAll();
    await app.close();
    expect((await gameRow()).stateRev).toBe(rev);

    await startApp();
    const hostAgain = await client(anna);
    expect((await hostAgain.joined(game.code)).rev).toBe(rev);
    expect(scores(hostAgain.view)).toEqual({ Ben: 100, Carl: 30 });
    expect(hostAgain.view.board[0]?.tiles[0]?.used).toBe(true);
    // Everyone gets a fresh grace period to come back.
    expect(hostAgain.view.players.map((player) => player.presence)).toEqual([
      'reconnecting',
      'reconnecting',
    ]);
    expect(hostAgain.hostView.turn).toBe(carl.id);

    const benAgain = await client(ben);
    await benAgain.joined(game.code);
    await hostAgain.until((view) => presenceOf(view, ben) === 'online');
    clock.advance(15_000);
    await hostAgain.until((view) => presenceOf(view, carl) === 'away');
    expect(hostAgain.hostView).toMatchObject({ turn: ben.id, displaced: carl.id });
  });
});

describe('the end', () => {
  it('celebrates the winner, records the results and frees the quiz for a new game', async () => {
    const { host, ben: benClient, carl: carlClient } = await runningGame();
    const play = async (questionId: string, correct: boolean) => {
      await host.ok({ type: 'openTile', questionId });
      await host.ok({ type: 'judge', correct });
    };
    await play('t1', true); // Ben +100
    await play('t2', true); // Carl +200
    await play('f1', true); // Ben +100
    await play('f2', false); // Carl −100, then Ben buzzes
    const windowId = (await benClient.until((v) => v.question?.buzzWindow != null)).question!
      .buzzWindow!.id;
    await benClient.ok({ type: 'buzz', windowId });
    await host.until((view) => view.question?.phase === 'taken');
    await host.ok({ type: 'judge', correct: true }); // Ben +100

    await vi.waitFor(() => expect(carlClient.fx).toContainEqual({ type: 'finale' }));
    const finale = await carlClient.until((view) => view.finale !== null);
    expect(finale.finale?.standings.map((s) => [s.name, s.score, s.rank, s.winner])).toEqual([
      ['Ben', 300, 1, true],
      ['Carl', 100, 2, false],
    ]);

    await host.ok({ type: 'endGame', record: true });
    const ended = await benClient.until((view) => view.status === 'finished');
    expect(ended.result).toMatchObject({ status: 'finished', recorded: true });
    expect(benClient.fx).toContainEqual({ type: 'gameEnded', status: 'finished', recorded: true });

    await expect.poll(async () => (await gameRow()).status).toBe('finished');
    const row = await gameRow();
    expect(row.recorded).toBe(true);
    expect(row.endedAt).toEqual(new Date(clock.now()));
    const results = await database.db
      .select()
      .from(gamePlayers)
      .where(eq(gamePlayers.gameId, game.id))
      .orderBy(gamePlayers.seat);
    const colors = new Map(ended.players.map((player) => [player.id, player.color]));
    expect(results.map(({ gameId: _, ...result }) => result)).toEqual([
      {
        userId: ben.id,
        seat: 0,
        name: 'Ben',
        color: colors.get(ben.id),
        teamName: null,
        finalScore: 300,
        rank: 1,
        isWinner: true,
        participated: true,
      },
      {
        userId: carl.id,
        seat: 1,
        name: 'Carl',
        color: colors.get(carl.id),
        teamName: null,
        finalScore: 100,
        rank: 2,
        isWinner: false,
        participated: true,
      },
    ]);

    // The code still shows the result: players see theirs, everyone else watches.
    const benAgain = await client(ben);
    expect((await benAgain.joined(game.code)).role).toBe('player');
    const late = await client(dora);
    expect((await late.joined(game.code)).role).toBe('spectator');
    expect(late.view.result?.standings[0]?.name).toBe('Ben');
    expect(await host.cmd({ type: 'openTile', questionId: 't1' })).toEqual({
      ok: false,
      code: 'INVALID_PHASE',
    });

    // Once nobody looks at it any more, the game leaves memory.
    pool.closeAll();
    await expect.poll(() => app.gameHub.loadedGames).toBe(0);
    const next = await openLobby(app, anna, quizId);
    expect(next.id).not.toBe(game.id);
  });
});
