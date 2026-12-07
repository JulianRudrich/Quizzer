import type { GameListResponse, GameSummary } from '@quizzer/shared';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../src/app';
import type { Database } from '../src/db/client';
import { games } from '../src/db/schema';
import { createPlayableQuiz, openLobby, smallQuiz } from './game-helpers';
import {
  createTestApp,
  devLogin,
  manualGameClock,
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
  app = await createTestApp(testEnv({ DEV_LOGIN: 'true' }), database, {
    gameClock: manualGameClock(),
  });
  anna = await devLogin(app, 'Anna');
  ben = await devLogin(app, 'Ben');
  carl = await devLogin(app, 'Carl');
});
afterEach(() => app.close());

function post(user: TestUser | null, payload: object) {
  return app.inject({
    method: 'POST',
    url: '/api/games',
    headers: user ? { cookie: user.cookie } : {},
    payload,
  });
}

async function openGames(user: TestUser): Promise<GameSummary[]> {
  const res = await app.inject({
    method: 'GET',
    url: '/api/games',
    headers: { cookie: user.cookie },
  });
  expect(res.statusCode).toBe(200);
  return res.json<GameListResponse>().games;
}

describe('opening a lobby', () => {
  it('gives the author a join code that everyone sees in the list of open games', async () => {
    const quiz = await createPlayableQuiz(app, database, anna);
    const res = await post(anna, { quizId: quiz.id });
    expect(res.statusCode).toBe(201);
    const { game } = res.json<{ game: GameSummary }>();
    expect(game).toMatchObject({
      quizTitle: 'Tierisch',
      status: 'lobby',
      host: { id: anna.id, displayName: 'Anna', avatarUrl: null },
      players: 0,
    });
    expect(game.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(Date.parse(game.createdAt)).not.toBeNaN();
    expect(await openGames(carl)).toEqual([game]);

    const [row] = await database.db.select().from(games).where(eq(games.id, game.id));
    expect(row?.quizSnapshot).toEqual(smallQuiz());
    expect(row?.state).toMatchObject({ status: 'lobby', players: {} });
  });

  it('leads co-authors into the game that is already open', async () => {
    const quiz = await createPlayableQuiz(app, database, anna);
    await app.inject({
      method: 'PUT',
      url: `/api/quizzes/${quiz.id}/collaborators/${ben.id}`,
      headers: { cookie: anna.cookie },
    });
    const first = await openLobby(app, anna, quiz.id);
    const again = await post(ben, { quizId: quiz.id });
    expect(again.statusCode).toBe(200);
    expect(again.json<{ game: GameSummary }>().game).toEqual(first);
  });

  it('opens one game when two authors click at the same moment', async () => {
    const quiz = await createPlayableQuiz(app, database, anna);
    const responses = await Promise.all([1, 2, 3].map(() => post(anna, { quizId: quiz.id })));
    const ids = new Set(responses.map((res) => res.json<{ game: GameSummary }>().game.id));
    expect(ids.size).toBe(1);
    expect(responses.map((res) => res.statusCode).sort()).toEqual([200, 200, 201]);
  });

  it('refuses guests, other people, unknown quizzes and quizzes that fail the play check', async () => {
    const quiz = await createPlayableQuiz(app, database, anna);
    expect((await post(null, { quizId: quiz.id })).statusCode).toBe(401);
    expect((await post(carl, { quizId: quiz.id })).json()).toMatchObject({ code: 'FORBIDDEN' });
    expect((await post(anna, { quizId: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(
      404,
    );
    expect((await post(anna, { quizId: 'nope' })).statusCode).toBe(400);

    // A fresh quiz from the template has no content yet.
    const empty = await app.inject({
      method: 'POST',
      url: '/api/quizzes',
      headers: { cookie: anna.cookie },
      payload: { title: 'Leer' },
    });
    const res = await post(anna, { quizId: empty.json<{ quiz: { id: string } }>().quiz.id });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'NOT_PLAYABLE' });
  });

  it('lists only open games and needs a login', async () => {
    const quiz = await createPlayableQuiz(app, database, anna);
    const game = await openLobby(app, anna, quiz.id);
    expect((await app.inject({ method: 'GET', url: '/api/games' })).statusCode).toBe(401);
    await database.db.update(games).set({ status: 'aborted' }).where(eq(games.id, game.id));
    expect(await openGames(ben)).toEqual([]);
    // The quiz can get a new lobby now.
    expect((await post(anna, { quizId: quiz.id })).statusCode).toBe(201);
  });
});

describe('abandoned games', () => {
  it('ends lobbies nobody touched for a day', async () => {
    const quiz = await createPlayableQuiz(app, database, anna);
    const game = await openLobby(app, anna, quiz.id);
    expect(await app.gameHub.endAbandoned(new Date(Date.now() - 60_000))).toBe(0);
    expect(await app.gameHub.endAbandoned(new Date(Date.now() + 60_000))).toBe(1);
    const [row] = await database.db.select().from(games).where(eq(games.id, game.id));
    expect(row).toMatchObject({ status: 'aborted', recorded: false });
    expect(await openGames(anna)).toEqual([]);
    // Nobody is in it, so it does not stay in memory.
    await expect.poll(() => app.gameHub.loadedGames).toBe(0);
  });
});
