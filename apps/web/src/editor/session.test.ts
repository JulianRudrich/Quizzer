import type { QuizOp, QuizOpsEvent } from '@quizzer/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSocket } from '../realtime/socket';
import { QuizEditorSession } from './session';
import { anna, FakeSocket, joinAck, QUIZ_ID, quizDetail } from './testing';

const detail = (version = 0) => quizDetail({ version });
const joined = joinAck;

const QUESTION = 'id2';
const setPrompt = (text: string): QuizOp => ({
  type: 'setQuestion',
  questionId: QUESTION,
  prompt: { text },
});
const promptOf = (session: QuizEditorSession) =>
  session.store.getState().quiz?.doc.rounds[0]?.categories[0]?.questions[0]?.prompt.text;

let socket: FakeSocket;
let session: QuizEditorSession;

async function settle() {
  await vi.advanceTimersByTimeAsync(0);
}

async function open(quiz = detail()) {
  session.start();
  socket.take('quiz:join').resolve(joined(quiz));
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  socket = new FakeSocket();
  session = new QuizEditorSession(socket as unknown as AppSocket, QUIZ_ID, {
    throttleMs: 400,
    retryMs: 2000,
  });
});

afterEach(() => {
  session.dispose();
  vi.useRealTimers();
});

describe('QuizEditorSession', () => {
  it('opens the quiz and shows it', async () => {
    expect(session.store.getState().status).toBe('loading');
    session.start();
    const join = socket.take('quiz:join');
    expect(join.payload).toEqual({ quizId: QUIZ_ID, clientId: session.clientId });
    join.resolve(joined());
    await settle();
    expect(session.store.getState()).toMatchObject({
      status: 'ready',
      owner: anna,
      access: 'owner',
      save: 'saved',
    });
    expect(session.store.getState().quiz?.title).toBe('Testquiz');
  });

  it('sends typing in throttled batches and is saved once the server applied them', async () => {
    await open();
    session.edit(setPrompt('W'));
    session.edit(setPrompt('Wer'));
    expect(promptOf(session)).toBe('Wer');
    expect(session.store.getState().save).toBe('saving');
    expect(socket.requests).toEqual([]);

    await vi.advanceTimersByTimeAsync(400);
    const ops = socket.take('quiz:ops');
    expect(ops.payload).toEqual({
      quizId: QUIZ_ID,
      clientId: session.clientId,
      batchId: 1,
      ops: [setPrompt('Wer')],
    });

    const applied: QuizOpsEvent = {
      quizId: QUIZ_ID,
      version: 1,
      ops: [setPrompt('Wer')],
      clientId: session.clientId,
      batchId: 1,
      by: anna.id,
    };
    socket.receive('quiz:ops', applied);
    ops.resolve({ ok: true, data: { version: 1, duplicate: false } });
    await settle();
    expect(session.store.getState().save).toBe('saved');
  });

  it('sends structural edits at once', async () => {
    await open();
    session.edit({ type: 'renameRound', roundId: 'id0', name: 'Vorrunde' }, { immediate: true });
    expect(socket.take('quiz:ops').payload).toMatchObject({ batchId: 1 });
  });

  it("shows other authors' edits", async () => {
    await open();
    socket.receive('quiz:ops', {
      quizId: QUIZ_ID,
      version: 1,
      ops: [setPrompt('von Ben')],
      clientId: 'ben-tab',
      batchId: 1,
      by: 'u-ben',
    });
    expect(promptOf(session)).toBe('von Ben');
  });

  it('keeps edits while offline and resends unconfirmed batches after reconnecting', async () => {
    await open();
    session.edit(setPrompt('eins'), { immediate: true });
    const first = socket.take('quiz:ops');
    socket.disconnect();
    first.reject(new Error('disconnected'));
    await settle();

    session.edit(setPrompt('zwei'));
    expect(session.store.getState().save).toBe('offline');
    await vi.advanceTimersByTimeAsync(400);
    expect(socket.requests).toEqual([]);

    socket.reconnect();
    // The server had not applied batch 1.
    socket.take('quiz:join').resolve(joined(detail(), 0));
    await settle();
    const resent = socket.take('quiz:ops');
    const fresh = socket.take('quiz:ops');
    expect(resent.payload).toMatchObject({ batchId: 1, ops: [setPrompt('eins')] });
    expect(fresh.payload).toMatchObject({ batchId: 2, ops: [setPrompt('zwei')] });
    expect(promptOf(session)).toBe('zwei');
  });

  it('opens the quiz again when it missed a batch', async () => {
    await open();
    socket.receive('quiz:ops', {
      quizId: QUIZ_ID,
      version: 3,
      ops: [],
      clientId: 'ben-tab',
      batchId: 7,
      by: 'u-ben',
    });
    expect(socket.take('quiz:join').payload).toMatchObject({ quizId: QUIZ_ID });
  });

  it('opens the quiz again when the server does not answer', async () => {
    await open();
    session.edit(setPrompt('x'), { immediate: true });
    socket.take('quiz:ops').reject(new Error('operation has timed out'));
    await settle();
    expect(socket.take('quiz:join')).toBeTruthy();
  });

  it('closes when the quiz is deleted or the user loses access', async () => {
    await open();
    socket.receive('quiz:closed', { quizId: QUIZ_ID, reason: 'revoked' });
    expect(session.store.getState()).toMatchObject({ status: 'closed', problem: 'revoked' });
  });

  it('closes when opening is refused', async () => {
    session.start();
    socket.take('quiz:join').resolve({ ok: false, code: 'FORBIDDEN' });
    await settle();
    expect(session.store.getState()).toMatchObject({ status: 'closed', problem: 'FORBIDDEN' });
  });

  it('retries opening after a server error', async () => {
    session.start();
    socket.take('quiz:join').resolve({ ok: false, code: 'INTERNAL' });
    await settle();
    expect(socket.requests).toEqual([]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(socket.take('quiz:join')).toBeTruthy();
  });

  it('tells the others what it works on, again after reconnecting', async () => {
    await open();
    const focus = { kind: 'question' as const, id: QUESTION };
    session.focus(focus);
    session.focus(focus);
    expect(socket.emitted).toEqual([{ event: 'quiz:focus', payload: { quizId: QUIZ_ID, focus } }]);
    socket.disconnect();
    socket.reconnect();
    socket.take('quiz:join').resolve(joined());
    await settle();
    expect(socket.emitted.at(-1)).toEqual({
      event: 'quiz:focus',
      payload: { quizId: QUIZ_ID, focus },
    });
  });

  it('sends what was typed last and leaves when disposed', async () => {
    await open();
    session.edit(setPrompt('zuletzt'));
    session.dispose();
    expect(socket.take('quiz:ops').payload).toMatchObject({ ops: [setPrompt('zuletzt')] });
    expect(socket.emitted.at(-1)).toEqual({ event: 'quiz:leave', payload: { quizId: QUIZ_ID } });
  });

  it('survives being started twice (React StrictMode)', async () => {
    session.start();
    session.dispose();
    session.start();
    // The first attempt is still on its way; no second one is sent.
    expect(socket.requests.filter((r) => r.event === 'quiz:join')).toHaveLength(1);
    socket.take('quiz:join').resolve(joined());
    await settle();
    expect(session.store.getState().status).toBe('ready');
  });
});
