import { defineConfig } from 'vitest/config';

// Keeps Vitest away from the Playwright *.spec.ts files.
export default defineConfig({
  test: {
    include: ['integration/**/*.test.ts'],
    globalSetup: './support/start-api.ts',
    // All tests share one API and reset it, so they run one at a time.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
