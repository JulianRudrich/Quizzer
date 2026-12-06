import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { App } from '../src/app';
import type { Database } from '../src/db/client';
import { createTestApp, testDatabase, testEnv } from './helpers';

describe('GET /api/health', () => {
  let database: Database;
  let app: App;

  beforeAll(async () => {
    database = testDatabase();
    app = await createTestApp(testEnv({ APP_NAME: 'Testpardy' }), database);
  });
  afterAll(async () => {
    await app.close();
    await database.close();
  });

  it('reports ok with the configured app name', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, appName: 'Testpardy' });
  });
});
