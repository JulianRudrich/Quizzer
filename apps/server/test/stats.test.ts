import { randomUUID } from 'node:crypto';
import { createGame } from '@quizzer/engine';
import { type Scenario, scenario } from '@quizzer/engine/testing';
import {
  createJoinCode,
  type HistoryGameResponse,
  type HistoryListResponse,
  type LeaderboardResponse,
  type QuizDoc,
} from '@quizzer/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../src/app';
import type { Database } from '../src/db/client';
import { games, media } from '../src/db/schema';
import { GameService } from '../src/games/service';
import { smallQuiz } from './game-helpers';
import {
  createTestApp,
  devLogin,
  manualGameClock,
  resetTables,
  type TestUser,
  testDatabase,
  testEnv,
} from './helpers';

const NOW = new Date('2026-06-15T12:00:00.000Z');

let database: Database;
beforeAll(() => {
  database = testDatabase();
});
afterAll(() => database.close());

let app: App;
let anna: TestUser;
let ben: TestUser;
let carl: TestUser;
let dora: TestUser;

beforeEach(async () => {
  await resetTables(database);
  app = await createTestApp(testEnv({ DEV_LOGIN: 'true' }), database, {
    now: () => NOW,
    gameClock: manualGameClock(NOW.getTime()),
  });
  anna = await devLogin(app, 'Anna');
  ben = await devLogin(app, 'Ben');
  carl = await devLogin(app, 'Carl');
  dora = await devLogin(app, 'Dora');
});
afterEach(() => app.close());

interface GameSpec {
  host?: TestUser;
  players: TestUser[];
  /** Commands after everyone joined (the scenario's player IDs are the users' IDs). */
  play: (s: Scenario) => void;
  endedAt?: string;
  quiz?: QuizDoc;
  title?: string;
}

/**
 * A game as a game room leaves it: the lobby row, then the final state saved through the game
 * service, which writes the results.
 */
async function playedGame({
  host = anna,
  players,
  play,
  endedAt = '2026-06-01T20:00:00.000Z',
  quiz = smallQuiz(),
  title = 'Tierisch',
}: GameSpec): Promise<string> {
  const [row] = await database.db
    .insert(games)
    .values({
      hostId: host.id,
      quizTitle: title,
      joinCode: createJoinCode(),
      status: 'lobby',
      quizSnapshot: quiz,
      state: createGame({ seed: 1, now: 0 }),
    })
    .returning({ id: games.id });
  const s = scenario({ quiz });
  for (const player of players) {
    s.system({ type: 'connected', player: { id: player.id, name: player.name, avatarUrl: null } });
  }
  play(s);
  const state = structuredClone(s.state);
  if (state.endedAt !== null) state.endedAt = Date.parse(endedAt);
  await new GameService(database.db, () => NOW).save(row!.id, { state, rev: 1 });
  return row!.id;
}

function get(user: TestUser | null, url: string) {
  return app.inject({ method: 'GET', url, headers: user ? { cookie: user.cookie } : {} });
}

async function leaderboard(query = '') {
  const res = await get(anna, `/api/leaderboard${query}`);
  expect(res.statusCode).toBe(200);
  return res.json<LeaderboardResponse>();
}

const row = (entry: LeaderboardResponse['players'][number]) => [
  entry.rank,
  entry.user.displayName,
  entry.games,
  entry.wins,
  entry.points,
  entry.best,
];

describe('the leaderboard', () => {
  it('counts recorded games: games, wins, points and best score, ranked by wins and games', async () => {
    // Ben wins with 150: he misses "Bellt" (−50), Carl buzzes in (+50), Ben answers "Gras" (+200).
    await playedGame({
      players: [ben, carl],
      play: (s) =>
        s
          .start({ turn: ben.id })
          .open('t1')
          .wrong()
          .buzz(carl.id)
          .right()
          .setTurn(ben.id)
          .playRight('f2')
          .end(),
    });
    // Carl wins with 200 against Dora; Anna joins too late to take part.
    await playedGame({
      host: ben,
      players: [carl, dora],
      play: (s) =>
        s
          .start({ turn: carl.id })
          .playRight('t2')
          .system({ type: 'connected', player: { id: anna.id, name: 'Anna', avatarUrl: null } })
          .end(),
    });
    // Not counted: a test game, an aborted game and an open lobby.
    await playedGame({ players: [dora, ben], play: (s) => s.start().playRight('t1').end(false) });
    await playedGame({ players: [dora, ben], play: (s) => s.start().end() });
    await playedGame({ players: [dora, ben], play: (s) => s.start() });

    const { players, quizmasters } = await leaderboard();
    expect(players.map(row)).toEqual([
      // Carl: two games, one win, 50 + 200 points.
      [1, 'Carl', 2, 1, 250, 200],
      [2, 'Ben', 1, 1, 150, 150],
      [3, 'Dora', 1, 0, 0, 0],
    ]);
    expect(quizmasters.map((q) => [q.rank, q.user.displayName, q.hosted])).toEqual([
      [1, 'Anna', 1],
      [1, 'Ben', 1],
    ]);
  });

  it('counts team games for every member with the team score, and filters by mode', async () => {
    await playedGame({
      players: [ben, carl, dora],
      play: (s) => {
        s.teams({ Rot: [ben.id, carl.id], Blau: [dora.id] });
        s.start({ turn: s.team('Rot') })
          .playRight('t1')
          .end();
      },
    });
    await playedGame({
      players: [ben, dora],
      play: (s) => s.start({ turn: dora.id }).playRight('t2').end(),
    });

    const teams = await leaderboard('?mode=teams');
    expect(teams.players.map(row)).toEqual([
      [1, 'Ben', 1, 1, 100, 100],
      [1, 'Carl', 1, 1, 100, 100],
      [3, 'Dora', 1, 0, 0, 0],
    ]);
    const solo = await leaderboard('?mode=solo');
    expect(solo.players.map(row)).toEqual([
      [1, 'Dora', 1, 1, 200, 200],
      [2, 'Ben', 1, 0, 0, 0],
    ]);
    // All games: everyone has one win; more games rank higher, then the name decides the order.
    expect((await leaderboard()).players.map(row)).toEqual([
      [1, 'Ben', 2, 1, 100, 100],
      [1, 'Dora', 2, 1, 200, 200],
      [3, 'Carl', 1, 1, 100, 100],
    ]);
  });

  it('limits to this year (German time) or the last 90 days', async () => {
    const win = (endedAt: string) =>
      playedGame({
        players: [ben, carl],
        endedAt,
        play: (s) => s.start({ turn: ben.id }).playRight('t1').end(),
      });
    // 00:30 on New Year's Day in Berlin counts for 2026; 23:30 on New Year's Eve does not.
    await win('2025-12-31T23:30:00.000Z');
    await win('2025-12-31T22:30:00.000Z');
    await win('2026-03-01T20:00:00.000Z');
    await win('2026-06-01T20:00:00.000Z');

    const games = async (period: string) =>
      (await leaderboard(`?period=${period}`)).players.find((p) => p.user.id === ben.id)?.games;
    expect(await games('all')).toBe(4);
    expect(await games('year')).toBe(3);
    expect(await games('90d')).toBe(1);
  });

  it('is for members only and checks its filters', async () => {
    expect((await get(null, '/api/leaderboard')).statusCode).toBe(401);
    expect((await get(anna, '/api/leaderboard?period=decade')).statusCode).toBe(400);
    expect(await leaderboard()).toEqual({ players: [], quizmasters: [] });
  });
});

describe('the history', () => {
  async function history(query = '') {
    const res = await get(carl, `/api/history${query}`);
    expect(res.statusCode).toBe(200);
    return res.json<HistoryListResponse>();
  }

  it('lists recorded evenings, newest first, page by page', async () => {
    const first = await playedGame({
      title: 'Erster Abend',
      endedAt: '2026-05-01T21:00:00.000Z',
      players: [ben, carl],
      play: (s) => s.start({ turn: ben.id }).playRight('t1').end(),
    });
    const second = await playedGame({
      host: ben,
      title: 'Teamabend',
      endedAt: '2026-05-08T21:00:00.000Z',
      players: [carl, dora],
      play: (s) => {
        s.teams({ Rot: [carl.id], Blau: [dora.id] });
        s.start({ turn: s.team('Blau') })
          .playRight('t1')
          .end();
      },
    });
    await playedGame({ players: [ben, carl], play: (s) => s.start().playRight('t1').end(false) });

    const page = await history('?limit=1');
    expect(page.games).toEqual([
      {
        id: second,
        quizTitle: 'Teamabend',
        host: { id: ben.id, displayName: 'Ben', avatarUrl: null },
        mode: 'teams',
        startedAt: expect.any(String) as string,
        endedAt: '2026-05-08T21:00:00.000Z',
        players: 2,
        winners: ['Blau'],
      },
    ]);
    expect(page.next).toEqual(expect.any(String));
    const rest = await history(`?limit=1&before=${encodeURIComponent(page.next!)}`);
    expect(rest.games.map((game) => [game.id, game.mode, game.winners])).toEqual([
      [first, 'solo', ['Ben']],
    ]);
    expect(rest.next).toBeNull();
    expect((await get(carl, '/api/history?before=gestern')).statusCode).toBe(400);
    expect((await get(null, '/api/history')).statusCode).toBe(401);
  });

  it('reports a game: standings and the played questions with answers and who got them', async () => {
    const id = await playedGame({
      players: [ben, carl],
      play: (s) =>
        s.start({ turn: ben.id }).open('t1').wrong().buzz(carl.id).right().adjust(ben.id, 20).end(),
    });
    const res = await get(dora, `/api/history/${id}`);
    expect(res.statusCode).toBe(200);
    const { game } = res.json<HistoryGameResponse>();

    expect(game.standings.map((s) => [s.rank, s.name, s.score, s.winner])).toEqual([
      [1, 'Carl', 50, true],
      [2, 'Ben', -30, false],
    ]);
    expect(game.adjustments.map(({ contestant, delta }) => [contestant, delta])).toEqual([
      ['Ben', 20],
    ]);
    const [animals, colours] = game.rounds[0]!.categories!;
    expect(animals!.questions[0]).toMatchObject({
      points: 100,
      played: true,
      prompt: { text: 'Bellt' },
      answer: { text: 'Hund' },
      attempts: [
        { contestant: 'Ben', kind: 'turn', correct: false, delta: -50 },
        { contestant: 'Carl', kind: 'buzz', correct: true, delta: 50 },
      ],
    });
    // Unplayed questions keep their secrets.
    expect(colours!.questions[0]).toEqual({
      points: 100,
      played: false,
      prompt: null,
      answer: null,
      attempts: [],
    });
    expect(res.body).not.toContain('Himmel');
    expect(res.body).not.toContain('Katze');
  });

  it('signs the files of played questions only', async () => {
    const file = async (status: 'ready' | 'failed') => {
      const mediaId = randomUUID();
      await database.db.insert(media).values({
        id: mediaId,
        ownerId: anna.id,
        kind: 'image',
        status,
        sourceMime: 'image/jpeg',
        sha256: randomUUID(),
        sizeBytes: 100,
      });
      return mediaId;
    };
    const [shown, broken, hidden] = [
      await file('ready'),
      await file('failed'),
      await file('ready'),
    ];
    const quiz = smallQuiz();
    const [animals, colours] = quiz.rounds[0]!.categories;
    const image = (mediaId: string) => ({ mediaId, reveal: 'none' as const, steps: 4 });
    animals!.questions[0]!.prompt.image = image(shown);
    animals!.questions[0]!.answer.image = image(broken);
    colours!.questions[0]!.prompt.image = image(hidden);
    const id = await playedGame({
      quiz,
      players: [ben, carl],
      play: (s) => s.start({ turn: ben.id }).playRight('t1').end(),
    });

    const res = await get(carl, `/api/history/${id}`);
    const question = res.json<HistoryGameResponse>().game.rounds[0]!.categories![0]!.questions[0]!;
    expect(question.prompt!.image!.url).toMatch(new RegExp(`^/m/${shown}/main\\?e=\\d+&s=`));
    expect(question.prompt!.image!.thumbUrl).toMatch(new RegExp(`^/m/${shown}/thumb\\?`));
    expect(question.answer!.image).toBeNull();
    expect(res.body).not.toContain(hidden);
    // The signature is accepted (403 otherwise); the test row has no file on disk.
    const served = await app.inject({ method: 'GET', url: question.prompt!.image!.url });
    expect(served.statusCode).toBe(404);
  });

  it('shows no test games, no aborted or open games and nothing to strangers', async () => {
    const test = await playedGame({
      players: [ben, carl],
      play: (s) => s.start().playRight('t1').end(false),
    });
    const open = await playedGame({ players: [ben, carl], play: (s) => s.start() });
    for (const id of [test, open, randomUUID(), 'kein-spiel']) {
      expect((await get(carl, `/api/history/${id}`)).statusCode).toBe(404);
    }
    const recorded = await playedGame({
      players: [ben, carl],
      play: (s) => s.start().playRight('t1').end(),
    });
    expect((await get(null, `/api/history/${recorded}`)).statusCode).toBe(401);
  });
});
