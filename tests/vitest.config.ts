import { defineConfig } from 'vitest/config';

// Keeps Vitest away from the Playwright *.spec.ts files.
export default defineConfig({
  test: { include: ['**/*.test.ts'] },
});
