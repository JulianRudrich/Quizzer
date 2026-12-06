import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    testTimeout: 15_000,
    // Resets the test database and applies all migrations once per run.
    globalSetup: ['./test/global-setup.ts'],
    // Test files share one database, so they run one after another.
    fileParallelism: false,
  },
});
