import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MeResponse } from '@quizzer/shared';
import { type App, type AppDeps, buildApp } from '../src/app';
import { createDatabase, type Database } from '../src/db/client';
import { type Env, parseEnv } from '../src/env';
import { TEST_DATABASE_URL } from './db-url';

export const DISCORD_ENV = {
  DISCORD_CLIENT_ID: 'client-id',
  DISCORD_CLIENT_SECRET: 'client-secret',
  DISCORD_GUILD_ID: '987654321098765432',
} as const;

/** Media files of the test run (wiped by the global setup). */
export const TEST_MEDIA_DIR = join(tmpdir(), 'quizzer-test-media');

export function testEnv(overrides: Record<string, string> = {}): Env {
  return parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: TEST_DATABASE_URL,
    PUBLIC_URL: 'http://localhost:5173',
    MEDIA_DIR: TEST_MEDIA_DIR,
    ...overrides,
  });
}

export function testDatabase(): Database {
  return createDatabase(TEST_DATABASE_URL, { max: 4 });
}

export async function resetTables(database: Database) {
  await database.sql`truncate table sessions, users cascade`;
}

export function createTestApp(env: Env, database: Database, deps: Omit<AppDeps, 'database'> = {}) {
  return buildApp(env, { ...deps, database });
}

/**
 * Clock for game rooms that only moves when told to: `advance` fires the timers that become due
 * (deadlines, throttled saves) in order.
 */
export function manualGameClock(start = Date.parse('2026-01-01T10:00:00.000Z')) {
  let current = start;
  const timers = new Set<{ at: number; callback: () => void }>();
  return {
    now: () => current,
    setTimer(callback: () => void, delayMs: number) {
      const timer = { at: current + delayMs, callback };
      timers.add(timer);
      return () => {
        timers.delete(timer);
      };
    },
    advance(ms: number) {
      const target = current + ms;
      for (;;) {
        let due: { at: number; callback: () => void } | undefined;
        for (const timer of timers)
          if (timer.at <= target && (!due || timer.at < due.at)) due = timer;
        if (!due) break;
        timers.delete(due);
        current = Math.max(current, due.at);
        due.callback();
      }
      current = target;
    },
    get pendingTimers() {
      return timers.size;
    },
  };
}

/** A controllable clock for session expiry tests. */
export function testClock(start = '2026-01-01T10:00:00.000Z') {
  let current = new Date(start);
  return {
    now: () => current,
    advance(ms: number) {
      current = new Date(current.getTime() + ms);
    },
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export interface FakeDiscordOptions {
  user?: Record<string, unknown>;
  /** `null` simulates a user who is not a member of the guild. */
  member?: Record<string, unknown> | null;
  tokenStatus?: number;
}

/** Satisfies the length check of MEDIA_SIGNING_SECRET (required in production). */
export const TEST_MEDIA_SECRET = 'test-media-signing-secret-0123456789abcdef';

export const FAKE_DISCORD_USER_ID = '123456789012345678';

/** Stands in for discord.com: answers the three calls the login flow makes. */
export function fakeDiscord(options: FakeDiscordOptions = {}) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetchImpl: typeof fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    calls.push({ url, init });
    if (url.endsWith('/oauth2/token')) {
      if (options.tokenStatus && options.tokenStatus !== 200) {
        return Promise.resolve(json({ error: 'invalid_grant' }, options.tokenStatus));
      }
      return Promise.resolve(
        json({ access_token: 'discord-access-token', token_type: 'Bearer', expires_in: 604800 }),
      );
    }
    if (url.endsWith('/users/@me')) {
      return Promise.resolve(
        json({
          id: FAKE_DISCORD_USER_ID,
          username: 'anna',
          global_name: 'Anna',
          avatar: null,
          ...options.user,
        }),
      );
    }
    if (url.includes('/users/@me/guilds/')) {
      if (options.member === null) {
        return Promise.resolve(json({ message: 'Unknown Guild', code: 10004 }, 404));
      }
      return Promise.resolve(json({ nick: 'Anni', avatar: null, roles: [], ...options.member }));
    }
    return Promise.resolve(json({ message: 'not mocked' }, 500));
  };
  return { fetch: fetchImpl, calls };
}

/** Turns light-my-request cookies into a Cookie header value. */
export function cookieHeader(cookies: Array<{ name: string; value: string }>): string {
  return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ');
}

export interface TestUser {
  id: string;
  name: string;
  /** Value for a Cookie header. */
  cookie: string;
  token: string;
}

/** Logs in through the development login (the app needs DEV_LOGIN=true). */
export async function devLogin(app: App, name: string): Promise<TestUser> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/dev-login', payload: { name } });
  const sid = res.cookies.find((cookie) => cookie.name === 'quizzer_sid');
  if (res.statusCode !== 200 || !sid) throw new Error(`dev login failed: ${res.statusCode}`);
  const { user } = res.json<MeResponse>();
  return { id: user.id, name, cookie: `quizzer_sid=${sid.value}`, token: sid.value };
}
