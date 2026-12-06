import type { CollaboratorsResponse, QuizListResponse, QuizSummary } from '@quizzer/shared';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

let database: Database;
beforeAll(() => {
  database = testDatabase();
});
afterAll(() => database.close());

let app: App;
let anna: TestUser;
let ben: TestUser;
let carl: TestUser;

beforeEach(async () => {
  await resetTables(database);
  app = await createTestApp(testEnv({ DEV_LOGIN: 'true' }), database);
  anna = await devLogin(app, 'Anna');
  ben = await devLogin(app, 'Ben');
  carl = await devLogin(app, 'Carl');
});
afterEach(() => app.close());

function call(
  user: TestUser | null,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) {
  return app.inject({
    method,
    url,
    headers: user ? { cookie: user.cookie } : {},
    ...(payload ? { payload } : {}),
  });
}

async function createQuiz(user: TestUser, title = 'Mein Quiz'): Promise<QuizSummary> {
  const res = await call(user, 'POST', '/api/quizzes', { title });
  expect(res.statusCode).toBe(201);
  return res.json<{ quiz: QuizSummary }>().quiz;
}

async function listAs(user: TestUser) {
  const res = await call(user, 'GET', '/api/quizzes');
  expect(res.statusCode).toBe(200);
  return res.json<QuizListResponse>().quizzes;
}

const ref = (user: TestUser) => ({ id: user.id, displayName: user.name, avatarUrl: null });

describe('quizzes', () => {
  it('need a login', async () => {
    expect((await call(null, 'GET', '/api/quizzes')).statusCode).toBe(401);
    expect((await call(null, 'POST', '/api/quizzes', { title: 'x' })).statusCode).toBe(401);
    expect((await call(null, 'GET', '/api/users')).statusCode).toBe(401);
  });

  it('are created in the classic format, owned by their creator', async () => {
    const quiz = await createQuiz(anna, '  Abend mit Anna ');
    expect(quiz).toMatchObject({
      title: 'Abend mit Anna',
      description: '',
      owner: ref(anna),
      collaborators: [],
      playable: false,
      access: 'owner',
    });
    const [row] = await database.db.select().from(quizzes).where(eq(quizzes.id, quiz.id));
    expect(row?.doc.rounds).toHaveLength(2);
    expect(row?.doc.rounds[1]?.rowPoints).toEqual([400, 600, 800, 1000]);
    expect(row?.version).toBe(0);
  });

  it('need a title', async () => {
    const res = await call(anna, 'POST', '/api/quizzes', { title: '   ' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'INVALID_PAYLOAD' });
  });

  it('are listed for everyone, without content and with the caller’s rights', async () => {
    const first = await createQuiz(anna, 'Erstes');
    const second = await createQuiz(ben, 'Zweites');
    const list = await listAs(ben);
    expect(list.map((q) => [q.id, q.access])).toEqual([
      [second.id, 'owner'],
      [first.id, 'none'],
    ]);
    expect(Object.keys(list[1]!).sort()).toEqual([
      'access',
      'collaborators',
      'description',
      'id',
      'owner',
      'playable',
      'title',
      'updatedAt',
    ]);
  });

  it('are deleted by their owner only', async () => {
    const quiz = await createQuiz(anna);
    expect((await call(ben, 'DELETE', `/api/quizzes/${quiz.id}`)).statusCode).toBe(403);
    expect((await call(anna, 'DELETE', `/api/quizzes/${quiz.id}`)).statusCode).toBe(204);
    expect(await listAs(anna)).toEqual([]);
    expect((await call(anna, 'DELETE', `/api/quizzes/${quiz.id}`)).statusCode).toBe(404);
    const [row] = await database.db.select().from(quizzes).where(eq(quizzes.id, quiz.id));
    expect(row?.deletedAt).toBeInstanceOf(Date);
  });

  it('answer malformed IDs with 400', async () => {
    const res = await call(anna, 'DELETE', '/api/quizzes/not-a-uuid');
    expect(res.statusCode).toBe(400);
  });

  it('refuse cross-site writes', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/quizzes',
      headers: { cookie: anna.cookie, origin: 'https://evil.example' },
      payload: { title: 'x' },
    });
    expect(res.statusCode).toBe(403);
  });
});

describe('co-authors', () => {
  async function add(actor: TestUser, quizId: string, user: { id: string }) {
    return call(actor, 'PUT', `/api/quizzes/${quizId}/collaborators/${user.id}`);
  }

  it('are added by the owner and get editing rights', async () => {
    const quiz = await createQuiz(anna);
    const res = await add(anna, quiz.id, ben);
    expect(res.statusCode).toBe(200);
    expect(res.json<CollaboratorsResponse>()).toEqual({ collaborators: [ref(ben)] });
    // Adding twice changes nothing.
    expect((await add(anna, quiz.id, ben)).json()).toEqual({ collaborators: [ref(ben)] });

    const [benView] = await listAs(ben);
    expect(benView).toMatchObject({ access: 'editor', collaborators: [ref(ben)] });
    expect((await listAs(carl))[0]?.access).toBe('none');
  });

  it('cannot be added by co-authors or others', async () => {
    const quiz = await createQuiz(anna);
    await add(anna, quiz.id, ben);
    expect((await add(ben, quiz.id, carl)).statusCode).toBe(403);
    expect((await add(carl, quiz.id, carl)).statusCode).toBe(403);
  });

  it('must be existing users other than the owner', async () => {
    const quiz = await createQuiz(anna);
    expect((await add(anna, quiz.id, anna)).json()).toMatchObject({ code: 'IS_OWNER' });
    const unknown = { id: '00000000-0000-4000-8000-000000000000' };
    expect((await add(anna, quiz.id, unknown)).statusCode).toBe(404);
    expect((await add(anna, unknown.id, ben)).statusCode).toBe(404);
  });

  it('are removed by the owner or leave on their own', async () => {
    const quiz = await createQuiz(anna);
    await add(anna, quiz.id, ben);
    await add(anna, quiz.id, carl);
    const url = (user: TestUser) => `/api/quizzes/${quiz.id}/collaborators/${user.id}`;

    expect((await call(ben, 'DELETE', url(carl))).statusCode).toBe(403);
    const left = await call(ben, 'DELETE', url(ben));
    expect(left.json()).toEqual({ collaborators: [ref(carl)] });
    const removed = await call(anna, 'DELETE', url(carl));
    expect(removed.json()).toEqual({ collaborators: [] });
    expect((await listAs(carl))[0]?.access).toBe('none');
  });
});

describe('users', () => {
  it('lists everyone who has logged in, by name', async () => {
    const res = await call(carl, 'GET', '/api/users');
    expect(res.json()).toEqual({ users: [ref(anna), ref(ben), ref(carl)] });
  });
});
