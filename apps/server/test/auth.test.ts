import type { MeResponse } from '@quizzer/shared';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../src/app';
import { hashToken } from '../src/auth/tokens';
import type { Database } from '../src/db/client';
import { sessions, users } from '../src/db/schema';
import { parseEnv } from '../src/env';
import {
  cookieHeader,
  createTestApp,
  DISCORD_ENV,
  FAKE_DISCORD_USER_ID,
  type FakeDiscordOptions,
  fakeDiscord,
  resetTables,
  testClock,
  TEST_MEDIA_SECRET,
  testDatabase,
  testEnv,
} from './helpers';

const DAY = 24 * 60 * 60 * 1000;

let database: Database;
beforeAll(() => {
  database = testDatabase();
});
afterAll(() => database.close());
beforeEach(() => resetTables(database));

/** Runs the full Discord login against a fake discord.com and returns the session cookie. */
async function discordLogin(app: App, returnTo = '/play/AB12') {
  const login = await app.inject({
    method: 'GET',
    url: `/api/auth/discord/login?returnTo=${encodeURIComponent(returnTo)}`,
  });
  const state = new URL(String(login.headers.location)).searchParams.get('state') ?? '';
  return app.inject({
    method: 'GET',
    url: `/api/auth/discord/callback?code=the-code&state=${state}`,
    headers: { cookie: cookieHeader(login.cookies) },
  });
}

function sessionCookieOf<C extends { name: string }>(res: { cookies: C[] }): C | undefined {
  return res.cookies.find((cookie) => cookie.name === 'quizzer_sid');
}

describe('Discord login', () => {
  let app: App;
  let discord: ReturnType<typeof fakeDiscord>;

  async function start(options: FakeDiscordOptions = {}, env: Record<string, string> = {}) {
    discord = fakeDiscord(options);
    app = await createTestApp(testEnv({ ...DISCORD_ENV, ...env }), database, {
      fetch: discord.fetch,
    });
  }
  afterEach(() => app.close());

  it('offers Discord as a provider', async () => {
    await start();
    const res = await app.inject({ method: 'GET', url: '/api/auth/providers' });
    expect(res.json()).toEqual({ discord: true, devLogin: false });
  });

  it('redirects to Discord with state, scopes and the exact callback URL', async () => {
    await start();
    const res = await app.inject({ method: 'GET', url: '/api/auth/discord/login' });

    expect(res.statusCode).toBe(302);
    const location = new URL(String(res.headers.location));
    expect(location.origin + location.pathname).toBe('https://discord.com/oauth2/authorize');
    expect(location.searchParams.get('client_id')).toBe('client-id');
    expect(location.searchParams.get('scope')).toBe('identify guilds.members.read');
    expect(location.searchParams.get('redirect_uri')).toBe(
      'http://localhost:5173/api/auth/discord/callback',
    );
    const state = location.searchParams.get('state');
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const stateCookie = res.cookies.find((cookie) => cookie.name === 'quizzer_oauth');
    expect(stateCookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(stateCookie?.value.startsWith(`${state}.`)).toBe(true);
  });

  it('logs a guild member in, stores only the token hash and returns to the page', async () => {
    await start();
    const res = await discordLogin(app, '/play/AB12');

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/play/AB12');
    const sid = sessionCookieOf(res);
    expect(sid).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(sid?.secure).toBeFalsy();

    // Token exchange used the code, the registered redirect URI and client credentials.
    const tokenCall = discord.calls.find((call) => call.url.endsWith('/oauth2/token'));
    expect(tokenCall?.init?.body).toBeInstanceOf(URLSearchParams);
    const body = tokenCall?.init?.body as URLSearchParams;
    expect(body.get('code')).toBe('the-code');
    expect(body.get('redirect_uri')).toBe('http://localhost:5173/api/auth/discord/callback');
    const headers = new Headers(tokenCall?.init?.headers);
    expect(headers.get('authorization')).toBe(
      `Basic ${Buffer.from('client-id:client-secret').toString('base64')}`,
    );

    const me = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: `quizzer_sid=${sid?.value}` },
    });
    expect(me.statusCode).toBe(200);
    const { user } = me.json<MeResponse>();
    expect(user).toMatchObject({ displayName: 'Anni', isAdmin: false });
    expect(user.avatarUrl).toMatch(/^https:\/\/cdn\.discordapp\.com\/embed\/avatars\/\d\.png$/);

    const [stored] = await database.db.select().from(sessions);
    expect(stored?.tokenHash.equals(hashToken(sid?.value ?? ''))).toBe(true);
  });

  it('prefers the server avatar and marks configured admins', async () => {
    await start(
      { user: { avatar: 'useravatar' }, member: { nick: null, avatar: 'guildavatar' } },
      { ADMIN_DISCORD_IDS: `111111111111111111, ${FAKE_DISCORD_USER_ID}` },
    );
    await discordLogin(app);

    const [user] = await database.db.select().from(users);
    expect(user).toMatchObject({
      discordId: FAKE_DISCORD_USER_ID,
      displayName: 'Anna',
      isAdmin: true,
      avatarUrl: `https://cdn.discordapp.com/guilds/${DISCORD_ENV.DISCORD_GUILD_ID}/users/${FAKE_DISCORD_USER_ID}/avatars/guildavatar.png?size=128`,
    });
  });

  it('updates the profile on the next login instead of creating a second user', async () => {
    await start();
    await discordLogin(app);
    await app.close();
    await start({ member: { nick: 'Anna die Große' } });
    await discordLogin(app);

    const all = await database.db.select().from(users);
    expect(all).toHaveLength(1);
    expect(all[0]?.displayName).toBe('Anna die Große');
  });

  it('refuses users who are not members of the guild', async () => {
    await start({ member: null });
    const res = await discordLogin(app);

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/no-access');
    expect(sessionCookieOf(res)).toBeUndefined();
    expect(await database.db.select().from(users)).toHaveLength(0);
  });

  it('rejects a callback whose state does not match the cookie', async () => {
    await start();
    const login = await app.inject({ method: 'GET', url: '/api/auth/discord/login' });
    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/discord/callback?code=the-code&state=forged',
      headers: { cookie: cookieHeader(login.cookies) },
    });

    expect(res.headers.location).toBe('/?login=failed');
    expect(discord.calls).toHaveLength(0);
  });

  it('rejects a callback without the state cookie', async () => {
    await start();
    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/discord/callback?code=the-code&state=whatever',
    });
    expect(res.headers.location).toBe('/?login=failed');
  });

  it('reports a cancelled consent as denied', async () => {
    await start();
    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/discord/callback?error=access_denied&state=x',
    });
    expect(res.headers.location).toBe('/?login=denied');
  });

  it('reports Discord errors as a failed login', async () => {
    await start({ tokenStatus: 400 });
    const res = await discordLogin(app);
    expect(res.headers.location).toBe('/?login=failed');
    expect(sessionCookieOf(res)).toBeUndefined();
  });

  it('never redirects to another site after login', async () => {
    await start();
    const res = await discordLogin(app, 'https://evil.example/steal');
    expect(res.headers.location).toBe('/');
  });
});

describe('sessions', () => {
  let app: App;
  const clock = testClock();

  beforeEach(async () => {
    app = await createTestApp(testEnv({ DEV_LOGIN: 'true' }), database, { now: clock.now });
  });
  afterEach(() => app.close());

  async function devLogin(name = 'Anna') {
    const res = await app.inject({ method: 'POST', url: '/api/auth/dev-login', payload: { name } });
    const sid = sessionCookieOf(res);
    if (!sid) throw new Error('no session cookie');
    return { res, cookie: `quizzer_sid=${sid.value}`, token: sid.value };
  }

  it('answers /api/me with 401 without a session', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/me' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ ok: false, code: 'UNAUTHENTICATED', message: 'Login required' });
  });

  it('accepts the session token as a bearer token', async () => {
    const { token } = await devLogin();
    const res = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
  });

  it('ignores garbage tokens and clears the cookie', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: 'quizzer_sid=not-a-real-token' },
    });
    expect(res.statusCode).toBe(401);
    const cleared = res.cookies.find((cookie) => cookie.name === 'quizzer_sid');
    expect(cleared?.value).toBe('');
  });

  it('slides the expiry forward at most once per hour', async () => {
    const { cookie, token } = await devLogin();
    const [created] = await database.db.select().from(sessions);

    clock.advance(30 * 60 * 1000);
    const early = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
    expect(early.statusCode).toBe(200);
    expect(sessionCookieOf(early)).toBeUndefined();

    clock.advance(31 * 60 * 1000);
    const later = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
    expect(later.statusCode).toBe(200);
    const refreshed = sessionCookieOf(later);
    expect(refreshed?.value).toBe(token);
    expect(refreshed?.expires?.getTime()).toBe(clock.now().getTime() + 30 * DAY);

    const [row] = await database.db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, hashToken(token)));
    expect(row?.expiresAt.getTime()).toBeGreaterThan(created?.expiresAt.getTime() ?? Infinity);
  });

  it('expires sessions after 30 days without activity', async () => {
    const { cookie } = await devLogin();
    clock.advance(30 * DAY + 1000);
    const res = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
    expect(res.statusCode).toBe(401);
  });

  it('logs out on the server, not just in the browser', async () => {
    const { cookie } = await devLogin();
    const logout = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie },
    });
    expect(logout.statusCode).toBe(204);
    expect(sessionCookieOf(logout)?.value).toBe('');

    const me = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
    expect(me.statusCode).toBe(401);
    expect(await database.db.select().from(sessions)).toHaveLength(0);
  });

  it('blocks state-changing requests from other origins', async () => {
    const { cookie } = await devLogin();
    const foreign = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie, origin: 'https://evil.example' },
    });
    expect(foreign.statusCode).toBe(403);
    expect(foreign.json()).toMatchObject({ code: 'FORBIDDEN' });

    const crossSite = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie, 'sec-fetch-site': 'cross-site' },
    });
    expect(crossSite.statusCode).toBe(403);

    const sameOrigin = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie, origin: 'http://localhost:5173' },
    });
    expect(sameOrigin.statusCode).toBe(204);
  });

  it('purges expired sessions', async () => {
    await devLogin('Anna');
    await devLogin('Ben');
    clock.advance(31 * DAY);
    const { SessionStore } = await import('../src/auth/sessions');
    const store = new SessionStore(database.db, 30 * DAY);
    expect(await store.purgeExpired(clock.now())).toBe(2);
  });
});

describe('dev login', () => {
  it('logs in by name and reuses the user for the same name', async () => {
    const app = await createTestApp(testEnv({ DEV_LOGIN: 'true' }), database);
    try {
      const first = await app.inject({
        method: 'POST',
        url: '/api/auth/dev-login',
        payload: { name: 'Ben' },
      });
      expect(first.statusCode).toBe(200);
      expect(first.json()).toMatchObject({ user: { displayName: 'Ben', isAdmin: false } });

      await app.inject({ method: 'POST', url: '/api/auth/dev-login', payload: { name: 'ben' } });
      expect(await database.db.select().from(users)).toHaveLength(1);

      const providers = await app.inject({ method: 'GET', url: '/api/auth/providers' });
      expect(providers.json()).toEqual({ discord: false, devLogin: true });
    } finally {
      await app.close();
    }
  });

  it('validates the name', async () => {
    const app = await createTestApp(testEnv({ DEV_LOGIN: 'true' }), database);
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/dev-login',
        payload: { name: '   ' },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' });
    } finally {
      await app.close();
    }
  });

  it('does not exist unless enabled', async () => {
    const app = await createTestApp(testEnv(), database);
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/dev-login',
        payload: { name: 'Ben' },
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('does not exist in production, and production refuses to start with it', async () => {
    expect(() =>
      parseEnv({ NODE_ENV: 'production', DEV_LOGIN: 'true', ...DISCORD_ENV }),
    ).toThrowError(/DEV_LOGIN: must not be enabled in production/);

    const app = await createTestApp(
      testEnv({
        NODE_ENV: 'production',
        LOG_LEVEL: 'silent',
        ...DISCORD_ENV,
        MEDIA_SIGNING_SECRET: TEST_MEDIA_SECRET,
        PUBLIC_URL: 'https://quiz.example.com',
      }),
      database,
    );
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/dev-login',
        headers: { origin: 'https://quiz.example.com' },
        payload: { name: 'Ben' },
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});

describe('secure cookies', () => {
  it('uses __Host- cookies with the Secure flag over HTTPS', async () => {
    const discord = fakeDiscord();
    const app = await createTestApp(
      testEnv({ ...DISCORD_ENV, PUBLIC_URL: 'https://quiz.example.com' }),
      database,
      { fetch: discord.fetch },
    );
    try {
      const login = await app.inject({ method: 'GET', url: '/api/auth/discord/login' });
      expect(login.cookies[0]).toMatchObject({ name: '__Host-oauth', secure: true, path: '/' });

      const state = new URL(String(login.headers.location)).searchParams.get('state') ?? '';
      const callback = await app.inject({
        method: 'GET',
        url: `/api/auth/discord/callback?code=c&state=${state}`,
        headers: { cookie: cookieHeader(login.cookies) },
      });
      const sid = callback.cookies.find((cookie) => cookie.name === '__Host-sid');
      expect(sid).toMatchObject({ secure: true, httpOnly: true, sameSite: 'Lax', path: '/' });
    } finally {
      await app.close();
    }
  });
});
