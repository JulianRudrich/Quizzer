import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// The e2e suite runs against the production build: the Fastify server serves the built SPA
// from apps/web/dist, exactly like in the Docker image. Run `pnpm build` first.
// It needs Postgres (docker-compose.dev.yml); the server applies migrations on start.
const port = Number(process.env.E2E_PORT ?? 4317);
const databaseUrl =
  process.env.E2E_DATABASE_URL ??
  process.env.TEST_DATABASE_URL ??
  'postgres://quizzer:quizzer@localhost:5432/quizzer_test';
const baseURL = `http://127.0.0.1:${port}`;
const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    locale: 'de-DE',
    trace: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node ../server/dist/main.js',
    url: `${baseURL}/api/health`,
    reuseExistingServer: !isCI,
    timeout: 30_000,
    env: {
      // "test" instead of "production" because e2e logs in via the dev login, which
      // production refuses (covered by the server tests).
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: String(port),
      PUBLIC_URL: baseURL,
      DATABASE_URL: databaseUrl,
      DEV_LOGIN: 'true',
      WEB_DIST_DIR: 'dist',
      // Uploads land outside the repository; the server converts them with ffmpeg.
      MEDIA_DIR: join(tmpdir(), 'quizzer-e2e-media'),
    },
  },
});
