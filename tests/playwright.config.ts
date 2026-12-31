import { defineConfig, devices } from '@playwright/test';

// Not Astro's default port, so a running `pnpm dev` is never tested by mistake.
// Set E2E_PORT when two worktrees run browser tests at the same time.
const port = process.env.E2E_PORT ?? '4399';
const baseURL = `http://127.0.0.1:${port}`;
const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  forbidOnly: isCI,
  retries: 0,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL, trace: 'retain-on-failure' },
  projects: [{ name: 'desktop-chrome', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `pnpm --filter @cloud-quezon/web run build && pnpm --filter @cloud-quezon/web run preview --host 127.0.0.1 --port ${port}`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
