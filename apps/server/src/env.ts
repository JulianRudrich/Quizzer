import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DEFAULT_APP_NAME } from '@quizzer/shared';
import { z } from 'zod';

const boolFromString = z
  .enum(['true', 'false', '1', '0', 'yes', 'no'])
  .transform((v) => v === 'true' || v === '1' || v === 'yes');

const discordId = z.string().regex(/^\d{15,22}$/, 'must be a Discord ID (snowflake)');

const discordIdList = z
  .string()
  .transform((s) =>
    s
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean),
  )
  .pipe(z.array(discordId));

export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().default('0.0.0.0'),
    PORT: z.coerce.number().int().positive().default(3000),
    /** Public base URL of the app as seen by browsers (OAuth redirect, origin checks, cookie flags). */
    PUBLIC_URL: z.url().default('http://localhost:5173'),
    APP_NAME: z.string().min(1).default(DEFAULT_APP_NAME),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    /** Set when running behind a reverse proxy (Caddy) so client IPs and protocol come from X-Forwarded-*. */
    TRUST_PROXY: boolFromString.default(false),
    DATABASE_URL: z.string().min(1).default('postgres://quizzer:quizzer@localhost:5432/quizzer'),
    /** Directory with the built SPA (apps/web/dist); when set, the server serves it with an SPA fallback. */
    WEB_DIST_DIR: z.string().optional(),

    /** Discord OAuth2 application (Developer Portal → OAuth2). */
    DISCORD_CLIENT_ID: z.string().min(1).optional(),
    DISCORD_CLIENT_SECRET: z.string().min(1).optional(),
    /** Only members of this Discord server may log in. */
    DISCORD_GUILD_ID: discordId.optional(),
    /** Comma-separated Discord user IDs that get admin rights. */
    ADMIN_DISCORD_IDS: discordIdList.default([]),
    /** Password-less login by name for local development and e2e tests. Refused in production. */
    DEV_LOGIN: boolFromString.default(false),
    SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  })
  .superRefine((env, ctx) => {
    const discordValues = [env.DISCORD_CLIENT_ID, env.DISCORD_CLIENT_SECRET, env.DISCORD_GUILD_ID];
    const configured = discordValues.filter((value) => value !== undefined).length;
    if (configured !== 0 && configured !== discordValues.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['DISCORD_CLIENT_ID'],
        message: 'set DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET and DISCORD_GUILD_ID together',
      });
    }
    if (env.NODE_ENV === 'production') {
      if (configured !== discordValues.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['DISCORD_CLIENT_ID'],
          message: 'Discord login must be configured in production',
        });
      }
      if (env.DEV_LOGIN) {
        ctx.addIssue({
          code: 'custom',
          path: ['DEV_LOGIN'],
          message: 'must not be enabled in production',
        });
      }
    }
  });

export type Env = z.infer<typeof EnvSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  // `FOO=` in a .env file means "not set", not "set to an empty string".
  const present = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value !== ''),
  );
  const result = EnvSchema.safeParse(present);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return result.data;
}

export interface DiscordSettings {
  clientId: string;
  clientSecret: string;
  guildId: string;
  redirectUri: string;
}

export function discordSettings(env: Env): DiscordSettings | null {
  if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET || !env.DISCORD_GUILD_ID) return null;
  return {
    clientId: env.DISCORD_CLIENT_ID,
    clientSecret: env.DISCORD_CLIENT_SECRET,
    guildId: env.DISCORD_GUILD_ID,
    redirectUri: new URL('/api/auth/discord/callback', env.PUBLIC_URL).toString(),
  };
}

export function devLoginEnabled(env: Env): boolean {
  return env.DEV_LOGIN && env.NODE_ENV !== 'production';
}

/** Origin that browsers send for same-site requests, e.g. "https://quiz.example.com". */
export function publicOrigin(env: Env): string {
  return new URL(env.PUBLIC_URL).origin;
}

/** Cookies get `Secure` (and the `__Host-` prefix) whenever the app is served over HTTPS. */
export function usesSecureCookies(env: Env): boolean {
  return new URL(env.PUBLIC_URL).protocol === 'https:';
}

/** Loads the nearest `.env` file (cwd or up to three parents) into process.env without overriding existing values. */
export function loadDotEnv(startDir = process.cwd()): string | undefined {
  let dir = resolve(startDir);
  for (let i = 0; i < 4; i++) {
    const candidate = join(dir, '.env');
    if (existsSync(candidate)) {
      process.loadEnvFile(candidate);
      return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}
