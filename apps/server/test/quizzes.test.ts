import { randomUUID } from 'node:crypto';
import {
  type CollaboratorsResponse,
  createDinopardyTemplate,
  createRound,
  defaultQuizSettings,
  type QuizDoc,
  type QuizListResponse,
  type QuizSummary,
} from '@quizzer/shared';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../src/app';
import type { Database } from '../src/db/client';
import { media, quizzes } from '../src/db/schema';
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

describe('quizzes from a document (imports)', () => {
  /** An upload of the user's, processed or not. */
  async function upload(owner: TestUser, status: 'ready' | 'processing' = 'ready') {
    const id = randomUUID();
    await database.db.insert(media).values({
      id,
      ownerId: owner.id,
      kind: 'image',
      status,
      sourceMime: 'image/jpeg',
      sha256: randomUUID(),
      sizeBytes: 100,
    });
    return id;
  }

  function importedDoc(imageId?: string): QuizDoc {
    const doc = createDinopardyTemplate();
    const question = doc.rounds[0]!.categories[0]!.questions[0]!;
    question.prompt = {
      text: 'Wer brüllt hier?',
      ...(imageId ? { image: { mediaId: imageId, reveal: 'none', steps: 4 } } : {}),
    };
    question.answer = { text: 'T-Rex' };
    return doc;
  }

  it('keep the document as it is, with the creator’s own files', async () => {
    const doc = importedDoc(await upload(anna));
    const res = await call(anna, 'POST', '/api/quizzes', { title: 'Altes Dinopardy', doc });
    expect(res.statusCode).toBe(201);
    const quiz = res.json<{ quiz: QuizSummary }>().quiz;
    expect(quiz).toMatchObject({ title: 'Altes Dinopardy', playable: true, access: 'owner' });
    const [row] = await database.db.select().from(quizzes).where(eq(quizzes.id, quiz.id));
    expect(row!.doc).toEqual(doc);
  });

  it('are not playable while a file is still being processed', async () => {
    const doc = importedDoc(await upload(anna, 'processing'));
    const res = await call(anna, 'POST', '/api/quizzes', { title: 'Import', doc });
    expect(res.json<{ quiz: QuizSummary }>().quiz.playable).toBe(false);
  });

  it('may not use files of others or IDs that are no uploads', async () => {
    for (const mediaId of [await upload(ben), randomUUID(), 'keine-uuid']) {
      const res = await call(anna, 'POST', '/api/quizzes', {
        title: 'Geliehen',
        doc: importedDoc(mediaId),
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ code: 'INVALID_MEDIA' });
    }
    expect(await listAs(anna)).toEqual([]);
  });

  it('need a valid document', async () => {
    const doc = importedDoc();
    // Rows and points no longer match.
    doc.rounds[0]!.categories[0]!.questions.pop();
    const res = await call(anna, 'POST', '/api/quizzes', { title: 'Kaputt', doc });
    expect(res.statusCode).toBe(400);
    expect(await listAs(anna)).toEqual([]);
  });

  it('may be larger than other requests', async () => {
    const rowPoints = [100, 200, 300, 400, 500, 600, 700, 800];
    const categoryNames = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    const doc: QuizDoc = {
      schemaVersion: 1,
      settings: defaultQuizSettings(),
      rounds: [1, 2, 3, 4, 5].map((n) => createRound({ name: `${n}`, rowPoints, categoryNames })),
    };
    for (const round of doc.rounds) {
      for (const question of round.categories.flatMap((category) => category.questions)) {
        question.prompt.text = 'ä'.repeat(1000);
        question.answer.text = 'ö'.repeat(1000);
      }
    }
    // 320 questions with 2000 two-byte characters each: about 1.3 MB.
    const res = await call(anna, 'POST', '/api/quizzes', { title: 'Riesig', doc });
    expect(res.statusCode).toBe(201);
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
