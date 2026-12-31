import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Starts one DynamoDB Local for all test files. Each file uses its own table.
    globalSetup: './test/global-setup.ts',
    setupFiles: './local/no-aws.ts',
    // One file at a time: the load tests need the database for themselves.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
