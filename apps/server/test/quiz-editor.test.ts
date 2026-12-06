import type { AddressInfo } from 'node:net';
import {
  type Ack,
  type ClientToServerEvents,
  createId,
  type EditableQuiz,
  type QuizDetail,
  type QuizJoinResult,
  type QuizOp,
  type QuizOpsResult,
  type QuizSummary,
  QuizSyncState,
  type ServerToClientEvents,
} from '@quizzer/shared';
import { eq } from 'drizzle-orm';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { App } from '../src/app';
import type { Database } from '../src/db/client';
import { quizzes } from '../src/db/schema';
import {
  createTestApp,
  devLogin,
  resetTables,
  type TestUser,
  testDatabase,
  testEnv,
} from './helpers';

type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
type Payload<E extends keyof ServerToClientEvents> = Parameters<ServerToClientEvents[E]>[0];

let database: Database;
beforeAll(() => {
  database = testDatabase();
});
afterAll(() => database.close());

let app: App;
let baseUrl: string;
let anna: TestUser;
let ben: TestUser;
let carl: TestUser;
let quiz: QuizSummary;
const sockets: ClientSocket[] = [];

beforeEach(async () => {
  await resetTables(database);
  app = await createTestApp(testEnv({ DEV_LOGIN: 'true' }), database);
  await app.listen({ host: '127.0.0.1', port: 0 });
  baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  anna = await devLogin(app, 'Anna');
  ben = await devLogin(app, 'Ben');
  carl = await devLogin(app, 'Carl');
  quiz = (
    await app.inject({
      method: 'POST',
      url: '/api/quizzes',
      headers: { cookie: anna.cookie },
      payload: { title: 'Gemeinsam' },
    })
  ).json<{ quiz: QuizSummary }>().quiz;
  await app.inject({
    method: 'PUT',
    url: `/api/quizzes/${quiz.id}/collaborators/${ben.id}`,
    headers: { cookie: anna.cookie },
  });
});

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.disconnect();
  await app.close();
});

function open(headers: Record<string, string>, auth?: { token: string }): ClientSocket {
  const socket: ClientSocket = connect(baseUrl, {
    path: '/socket.io',
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
    extraHeaders: headers,
    ...(auth ? { auth } : {}),
  });
  sockets.push(socket);
  return socket;
}

/** 'connected', or the reason the connection was refused. */
function outcome(socket: ClientSocket): Promise<string> {
  return new Promise((resolve) => {
    socket.once('connect', () => resolve('connected'));
    socket.once('connect_error', (err) => resolve(err.message));
  });
}

async function connectAs(user: TestUser): Promise<ClientSocket> {
  const socket = open({ cookie: user.cookie });
  expect(await outcome(socket)).toBe('connected');
  return socket;
}

// `timeout()` loses the acknowledgement types of the event map.
function join(
  socket: ClientSocket,
  quizId = quiz.id,
  clientId = createId(),
): Promise<Ack<QuizJoinResult>> {
  return socket.timeout(5000).emitWithAck('quiz:join', { quizId, clientId }) as Promise<
    Ack<QuizJoinResult>
  >;
}

function sendOps(
  socket: ClientSocket,
  clientId: string,
  batchId: number,
  ops: unknown[],
): Promise<Ack<QuizOpsResult>> {
  const payload = { quizId: quiz.id, clientId, batchId, ops: ops as QuizOp[] };
  return socket.timeout(5000).emitWithAck('quiz:ops', payload) as Promise<Ack<QuizOpsResult>>;
}

function record<E extends keyof ServerToClientEvents>(socket: ClientSocket, event: E) {
  const events: Payload<E>[] = [];
  // Socket.IO's typed `on` cannot express a generic event name.
  (socket.on as (event: E, listener: (payload: Payload<E>) => void) => void)(event, (payload) =>
    events.push(payload),
  );
  return events;
}

function joined(ack: Ack<QuizJoinResult>): QuizJoinResult {
  if (!ack.ok) throw new Error(`join failed: ${ack.code}`);
  return ack.data;
}

async function storedQuiz() {
  const [row] = await database.db.select().from(quizzes).where(eq(quizzes.id, quiz.id));
  if (!row) throw new Error('quiz gone');
  return row;
}

const firstQuestionId = (detail: QuizDetail) =>
  detail.doc.rounds[0]!.categories[0]!.questions[0]!.id;
const setPrompt = (questionId: string, text: string): QuizOp => ({
  type: 'setQuestion',
  questionId,
  prompt: { text },
});

describe('connecting', () => {
  it('needs a session', async () => {
    expect(await outcome(open({}))).toBe('UNAUTHENTICATED');
    expect(await outcome(open({ cookie: 'quizzer_sid=forged' }))).toBe('UNAUTHENTICATED');
  });

  it('accepts the session token instead of the cookie', async () => {
    expect(await outcome(open({}, { token: anna.token }))).toBe('connected');
  });

  it('refuses browsers on other sites', async () => {
    const socket = open({ cookie: anna.cookie, origin: 'https://evil.example' });
    expect(await outcome(socket)).not.toBe('connected');
  });

  it('ends the connections of a session that logs out', async () => {
    const socket = await connectAs(anna);
    const other = await connectAs(ben);
    const disconnected = new Promise((resolve) => socket.once('disconnect', resolve));
    await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie: anna.cookie } });
    await disconnected;
    expect(other.connected).toBe(true);
  });
});

describe('opening a quiz', () => {
  it('gives its authors the whole quiz and who else is editing', async () => {
    const socket = await connectAs(ben);
    const data = joined(await join(socket));
    expect(data.quiz).toMatchObject({
      id: quiz.id,
      title: 'Gemeinsam',
      version: 0,
      access: 'editor',
    });
    expect(data.quiz.doc.rounds).toHaveLength(2);
    expect(data.lastBatchId).toBe(0);
    expect(data.presence).toEqual([
      { user: { id: ben.id, displayName: 'Ben', avatarUrl: null }, focus: null },
    ]);
  });

  it('refuses everyone else, unknown quizzes and malformed requests', async () => {
    const socket = await connectAs(carl);
    expect(await join(socket)).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(await join(socket, '00000000-0000-4000-8000-000000000000')).toEqual({
      ok: false,
      code: 'NOT_FOUND',
    });
    expect(await join(socket, 'nope')).toEqual({ ok: false, code: 'INVALID_PAYLOAD' });
  });
});

describe('editing', () => {
  it('applies a batch and tells every editor, the author included', async () => {
    const annaSocket = await connectAs(anna);
    const benSocket = await connectAs(ben);
    const detail = joined(await join(annaSocket)).quiz;
    joined(await join(benSocket));
    const annaOps = record(annaSocket, 'quiz:ops');
    const benOps = record(benSocket, 'quiz:ops');

    const ops: QuizOp[] = [
      { type: 'setMeta', title: 'Neuer Titel' },
      setPrompt(firstQuestionId(detail), 'Wie heißt der Dino?'),
    ];
    expect(await sendOps(annaSocket, 'anna-tab-1', 1, ops)).toEqual({
      ok: true,
      data: { version: 1, duplicate: false },
    });
    const expected = {
      quizId: quiz.id,
      version: 1,
      ops,
      clientId: 'anna-tab-1',
      batchId: 1,
      by: anna.id,
    };
    await vi.waitFor(() => expect(benOps).toEqual([expected]));
    expect(annaOps).toEqual([expected]);

    const row = await storedQuiz();
    expect(row.version).toBe(1);
    expect(row.title).toBe('Neuer Titel');
    expect(row.doc.rounds[0]?.categories[0]?.questions[0]?.prompt.text).toBe('Wie heißt der Dino?');
    // One question has content now, so a lobby could be opened.
    expect(row.playable).toBe(true);
  });

  it('applies a batch sent again after a reconnect only once', async () => {
    const socket = await connectAs(anna);
    const detail = joined(await join(socket, quiz.id, 'anna-tab-1')).quiz;
    const ops = [setPrompt(firstQuestionId(detail), 'einmal')];
    await sendOps(socket, 'anna-tab-1', 1, ops);
    socket.disconnect();

    const again = await connectAs(anna);
    const rejoined = joined(await join(again, quiz.id, 'anna-tab-1'));
    expect(rejoined.lastBatchId).toBe(1);
    expect(rejoined.quiz.version).toBe(1);
    const events = record(again, 'quiz:ops');
    expect(await sendOps(again, 'anna-tab-1', 1, ops)).toEqual({
      ok: true,
      data: { version: 1, duplicate: true },
    });
    expect(events).toEqual([]);
    expect((await storedQuiz()).version).toBe(1);
    // Another tab of the same user has its own count.
    expect(joined(await join(again, quiz.id, 'anna-tab-2')).lastBatchId).toBe(0);
  });

  it('skips ops whose targets another author removed', async () => {
    const annaSocket = await connectAs(anna);
    const benSocket = await connectAs(ben);
    const detail = joined(await join(annaSocket)).quiz;
    joined(await join(benSocket));
    const category = detail.doc.rounds[0]!.categories[0]!;
    const events = record(benSocket, 'quiz:ops');

    await sendOps(annaSocket, 'anna-tab-1', 1, [
      { type: 'removeCategory', categoryId: category.id },
    ]);
    const ack = await sendOps(benSocket, 'ben-tab-1', 1, [
      setPrompt(category.questions[0]!.id, 'zu spät'),
      { type: 'setMeta', description: 'kommt an' },
    ]);
    expect(ack).toEqual({ ok: true, data: { version: 2, duplicate: false } });
    await vi.waitFor(() =>
      expect(events.find((e) => e.version === 2)?.ops).toEqual([
        { type: 'setMeta', description: 'kommt an' },
      ]),
    );
  });

  it('refuses batches before the quiz is open and malformed batches', async () => {
    const socket = await connectAs(anna);
    expect(await sendOps(socket, 'anna-tab-1', 1, [{ type: 'setMeta', title: 'x' }])).toMatchObject(
      {
        ok: false,
        code: 'FORBIDDEN',
      },
    );
    joined(await join(socket));
    const malformed = await sendOps(socket, 'anna-tab-1', 1, []);
    expect(malformed).toEqual({ ok: false, code: 'INVALID_PAYLOAD' });
  });

  it('lets two editors with local state converge', async () => {
    const editors = await Promise.all(
      [anna, ben].map(async (user) => new Editor(await connectAs(user))),
    );
    await Promise.all(editors.map((editor) => editor.open()));
    const [a, b] = editors as [Editor, Editor];
    const round = a.sync.view.doc.rounds[0]!;
    const [first, second] = round.categories;

    a.sync.edit({ type: 'setMeta', title: 'Von Anna' });
    a.sync.edit(setPrompt(first!.questions[0]!.id, 'A1'));
    b.sync.edit(setPrompt(first!.questions[0]!.id, 'B1'));
    b.sync.edit({ type: 'renameCategory', categoryId: second!.id, name: 'Von Ben' });
    await Promise.all([a.flush(), b.flush()]);
    a.sync.edit({ type: 'removeCategory', categoryId: second!.id });
    b.sync.edit({ type: 'renameCategory', categoryId: second!.id, name: 'Weg?' });
    b.sync.edit({
      type: 'addRow',
      roundId: round.id,
      index: 4,
      points: 600,
      questionIds: Object.fromEntries(round.categories.map((c) => [c.id, createId()])),
    });
    await Promise.all([b.flush(), a.flush()]);

    const row = await storedQuiz();
    const server: EditableQuiz = { title: row.title, description: row.description, doc: row.doc };
    for (const editor of editors) {
      await vi.waitFor(() => expect(editor.sync.version).toBe(row.version));
      expect(editor.results).not.toContain('resync');
      expect(editor.sync.dirty).toBe(false);
      expect(editor.sync.view).toEqual(server);
    }
    expect(server.title).toBe('Von Anna');
  });
});

/** A minimal editor client, as the web app runs it. */
class Editor {
  readonly clientId = createId();
  sync!: QuizSyncState;
  readonly results: string[] = [];

  constructor(readonly socket: ClientSocket) {
    socket.on('quiz:ops', (event) => {
      if (event.quizId === quiz.id) this.results.push(this.sync.applied(event));
    });
  }

  async open() {
    const { quiz: detail, lastBatchId } = joined(await join(this.socket, quiz.id, this.clientId));
    const editable = { title: detail.title, description: detail.description, doc: detail.doc };
    if (this.sync) this.sync.reset(editable, detail.version, lastBatchId);
    else this.sync = new QuizSyncState(editable, detail.version, this.clientId);
  }

  async flush() {
    const batch = this.sync.takeBatch();
    if (!batch) return;
    const ack = await sendOps(this.socket, this.clientId, batch.id, batch.ops);
    if (!ack.ok || ack.data.duplicate) this.sync.discard(batch.id);
  }
}

describe('presence', () => {
  it('shows who is editing what, and who left', async () => {
    const annaSocket = await connectAs(anna);
    const detail = joined(await join(annaSocket)).quiz;
    const presence = record(annaSocket, 'quiz:presence');
    const benSocket = await connectAs(ben);
    joined(await join(benSocket));
    const annaRef = { id: anna.id, displayName: 'Anna', avatarUrl: null };
    const benRef = { id: ben.id, displayName: 'Ben', avatarUrl: null };

    await vi.waitFor(() =>
      expect(presence.at(-1)?.members).toEqual([
        { user: annaRef, focus: null },
        { user: benRef, focus: null },
      ]),
    );
    const focus = { kind: 'question' as const, id: firstQuestionId(detail) };
    benSocket.emit('quiz:focus', { quizId: quiz.id, focus });
    await vi.waitFor(() => expect(presence.at(-1)?.members[1]).toEqual({ user: benRef, focus }));
    benSocket.disconnect();
    await vi.waitFor(() =>
      expect(presence.at(-1)?.members).toEqual([{ user: annaRef, focus: null }]),
    );
  });
});

describe('access changes', () => {
  it('closes the editor of a removed co-author and stops sending them edits', async () => {
    const annaSocket = await connectAs(anna);
    const benSocket = await connectAs(ben);
    joined(await join(annaSocket));
    joined(await join(benSocket));
    const closed = record(benSocket, 'quiz:closed');
    const benOps = record(benSocket, 'quiz:ops');
    const collaborators = record(annaSocket, 'quiz:collaborators');

    await app.inject({
      method: 'DELETE',
      url: `/api/quizzes/${quiz.id}/collaborators/${ben.id}`,
      headers: { cookie: anna.cookie },
    });
    await vi.waitFor(() => expect(closed).toEqual([{ quizId: quiz.id, reason: 'revoked' }]));
    await vi.waitFor(() => expect(collaborators).toEqual([{ quizId: quiz.id, collaborators: [] }]));

    await sendOps(annaSocket, 'anna-tab-1', 1, [{ type: 'setMeta', title: 'Geheim' }]);
    expect(
      await sendOps(benSocket, 'ben-tab-1', 1, [{ type: 'setMeta', title: 'Ben war hier' }]),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(await join(benSocket)).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(benOps).toEqual([]);
  });

  it('closes all editors when the quiz is deleted', async () => {
    const annaSocket = await connectAs(anna);
    const benSocket = await connectAs(ben);
    joined(await join(annaSocket));
    joined(await join(benSocket));
    const closed = [record(annaSocket, 'quiz:closed'), record(benSocket, 'quiz:closed')];

    await app.inject({
      method: 'DELETE',
      url: `/api/quizzes/${quiz.id}`,
      headers: { cookie: anna.cookie },
    });
    for (const events of closed) {
      await vi.waitFor(() => expect(events).toEqual([{ quizId: quiz.id, reason: 'deleted' }]));
    }
    expect(await join(benSocket)).toEqual({ ok: false, code: 'NOT_FOUND' });
  });
});
