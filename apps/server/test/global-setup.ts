import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { runMigrations } from '../src/db/migrate';
import { TEST_DATABASE_URL } from './db-url';

export default async function setup() {
  // Same folder as TEST_MEDIA_DIR in helpers.ts (not imported: this runs outside the workers).
  await rm(join(tmpdir(), 'quizzer-test-media'), { recursive: true, force: true });
  const sql = postgres(TEST_DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    await sql`drop schema if exists drizzle cascade`;
    await sql`drop schema if exists public cascade`;
    await sql`create schema public`;
  } catch (err) {
    throw new Error(
      `Test database not reachable at ${TEST_DATABASE_URL}. ` +
        'Start it with `docker compose -f docker-compose.dev.yml up -d` or set TEST_DATABASE_URL.',
      { cause: err },
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
  await runMigrations(TEST_DATABASE_URL);
}
