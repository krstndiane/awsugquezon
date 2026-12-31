import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Starts one DynamoDB Local for all test files. Each file uses its own table.
    globalSetup: './test/global-setup.ts',
    setupFiles: './local/no-aws.ts',
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
