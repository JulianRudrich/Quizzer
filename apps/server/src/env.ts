import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DEFAULT_APP_NAME } from '@quizzer/shared';
import { z } from 'zod';

const boolFromString = z
  .enum(['true', 'false', '1', '0', 'yes', 'no'])
  .transform((v) => v === 'true' || v === '1' || v === 'yes');

export const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(3000),
  /** Public base URL of the app as seen by browsers (used for OAuth redirects and origin checks). */
  PUBLIC_URL: z.url().default('http://localhost:5173'),
  APP_NAME: z.string().min(1).default(DEFAULT_APP_NAME),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Set when running behind a reverse proxy (Caddy) so client IPs and protocol are taken from X-Forwarded-*. */
  TRUST_PROXY: boolFromString.default(false),
  DATABASE_URL: z.string().min(1).default('postgres://quizzer:quizzer@localhost:5432/quizzer'),
  /** Directory with the built SPA (apps/web/dist); when set, the server serves it with an SPA fallback. */
  WEB_DIST_DIR: z.string().optional(),
});

export type Env = z.infer<typeof EnvSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return result.data;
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
