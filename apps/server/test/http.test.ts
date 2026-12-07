import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { App } from '../src/app';
import type { Database } from '../src/db/client';
import { createTestApp, testDatabase, testEnv } from './helpers';

let database: Database;
beforeAll(() => {
  database = testDatabase();
});
afterAll(() => database.close());

describe('without a built SPA', () => {
  let app: App;
  beforeAll(async () => {
    app = await createTestApp(testEnv(), database);
  });
  afterAll(() => app.close());

  it('answers unknown routes with the uniform JSON 404', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/does-not-exist' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ ok: false, code: 'NOT_FOUND', message: 'Not found' });
  });

  it('does not serve HTML when no SPA is configured', async () => {
    const res = await app.inject({ method: 'GET', url: '/play/AB12' });
    expect(res.statusCode).toBe(404);
  });
});

describe('with a built SPA', () => {
  let app: App;
  let dist: string;

  beforeAll(async () => {
    dist = mkdtempSync(join(tmpdir(), 'quizzer-dist-'));
    mkdirSync(join(dist, 'assets'));
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>SPA</title>');
    writeFileSync(join(dist, 'assets', 'app-abc123.js'), 'console.log(1)');
    app = await createTestApp(testEnv({ WEB_DIST_DIR: dist }), database);
  });
  afterAll(async () => {
    await app.close();
    rmSync(dist, { recursive: true, force: true });
  });

  it('serves index.html at the root without long-term caching', async () => {
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(res.body).toContain('<title>SPA</title>');
  });

  it('serves hashed assets as immutable', async () => {
    const res = await app.inject({ method: 'GET', url: '/assets/app-abc123.js' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('boots the SPA for client-side routes', async () => {
    const res = await app.inject({ method: 'GET', url: '/play/AB12?x=1' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  it('answers unsigned media links with an error, not the SPA', async () => {
    const res = await app.inject({ method: 'GET', url: '/m/abc/main' });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });

  it.each(['/assets/missing.js', '/api/nope', '/m/abc', '/robots.txt'])(
    'returns a real 404 for %s',
    async (url) => {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    },
  );

  it('does not fall back to the SPA for non-GET requests', async () => {
    const res = await app.inject({ method: 'POST', url: '/play/AB12' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'NOT_FOUND' });
  });
});
