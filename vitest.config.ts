import { defineConfig } from 'vitest/config';

// Vitest runs *.test.ts files. Playwright runs *.spec.ts files in tests/e2e.
export default defineConfig({
  test: {
    projects: ['apps/*', 'services/*', 'packages/*', 'content', 'infra', 'tests'],
  },
});
