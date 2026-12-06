import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { parseEnv } from '../src/env';

describe('GET /api/health', () => {
  const appPromise = buildApp(parseEnv({ NODE_ENV: 'test', APP_NAME: 'Testpardy' }));

  afterAll(async () => {
    await (await appPromise).close();
  });

  it('reports ok with the configured app name', async () => {
    const app = await appPromise;
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, appName: 'Testpardy' });
  });
});
