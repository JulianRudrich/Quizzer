import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../src/app';
import type { Database } from '../src/db/client';
import {
  createTestApp,
  devLogin,
  resetTables,
  type TestUser,
  testClock,
  testDatabase,
  testEnv,
} from './helpers';

const ID = 'dQw4w9WgXcQ';
const OEMBED = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(
  `https://www.youtube.com/watch?v=${ID}`,
)}`;

let database: Database;
beforeAll(() => {
  database = testDatabase();
});
afterAll(() => database.close());

let app: App;
let clock: ReturnType<typeof testClock>;
let anna: TestUser;
/** What YouTube answers (the tests play YouTube); every request is recorded. */
let youtube: (url: string) => Response;
let asked: string[];

beforeEach(async () => {
  await resetTables(database);
  clock = testClock();
  asked = [];
  youtube = () => new Response('not set', { status: 500 });
  const fakeFetch = (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    asked.push(url);
    return Promise.resolve(youtube(url));
  };
  app = await createTestApp(testEnv({ DEV_LOGIN: 'true' }), database, {
    now: clock.now,
    fetch: fakeFetch,
  });
  anna = await devLogin(app, 'Anna');
});
afterEach(() => app.close());

function inspect(user: TestUser | null, videoId: unknown = ID) {
  return app.inject({
    method: 'POST',
    url: '/api/media/youtube/inspect',
    headers: user ? { cookie: user.cookie } : {},
    payload: { videoId },
  });
}

describe('YouTube clips', () => {
  it('tells authors whether a video can be played, with its title', async () => {
    youtube = () =>
      Response.json({
        title: 'Never Gonna Give You Up',
        author_name: 'Rick Astley',
        thumbnail_url: 'https://i.ytimg.com/vi/x/hqdefault.jpg',
        html: '<iframe></iframe>',
      });
    const res = await inspect(anna);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({
      status: 'ok',
      title: 'Never Gonna Give You Up',
      author: 'Rick Astley',
    });
    expect(asked).toEqual([OEMBED]);

    // Asked once an hour per video.
    await inspect(anna);
    expect(asked).toHaveLength(1);
    clock.advance(61 * 60 * 1000);
    await inspect(anna);
    expect(asked).toHaveLength(2);
  });

  it('explains videos that cannot be played', async () => {
    const answers: [number, string][] = [
      [401, 'notEmbeddable'],
      [403, 'notEmbeddable'],
      [404, 'notFound'],
      [400, 'notFound'],
      [500, 'unknown'],
    ];
    for (const [index, [status, expected]] of answers.entries()) {
      const videoId = `video${index}`.padEnd(11, '_');
      youtube = () => new Response('', { status });
      expect((await inspect(anna, videoId)).json(), String(status)).toEqual({ status: expected });
    }
  });

  it('says it does not know when YouTube cannot be asked, and asks again next time', async () => {
    youtube = () => {
      throw new TypeError('fetch failed');
    };
    expect((await inspect(anna)).json()).toEqual({ status: 'unknown' });
    youtube = () => new Response('<html>', { status: 200 });
    expect((await inspect(anna)).json()).toEqual({ status: 'unknown' });
    youtube = () => Response.json({ title: 'Da', author_name: 'Kanal' });
    expect((await inspect(anna)).json()).toMatchObject({ status: 'ok', title: 'Da' });
    expect(asked).toHaveLength(3);
  });

  it('needs a login and a video ID', async () => {
    expect((await inspect(null)).statusCode).toBe(401);
    expect((await inspect(anna, 'kurz')).statusCode).toBe(400);
    expect((await inspect(anna, `https://youtu.be/${ID}`)).statusCode).toBe(400);
    expect(asked).toEqual([]);
  });
});
