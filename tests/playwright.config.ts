import { mkdirSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';
import {
  apiCommand,
  apiOrigin,
  mailDir,
  repoRoot,
  serverEnv,
  siteOrigin,
  webCommand,
} from './support/env.ts';

const isCI = Boolean(process.env.CI);
mkdirSync(mailDir, { recursive: true });

const server = { cwd: repoRoot, env: serverEnv, reuseExistingServer: false, timeout: 180_000 };

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  forbidOnly: isCI,
  // A test that fails once and passes later is unstable, not passed (brief, section 10).
  retries: 0,
  // All tests share one API and reset it, so they run one at a time. fullyParallel only lets
  // --shard split them evenly; every shard needs its own ports.
  workers: 1,
  fullyParallel: true,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: siteOrigin, trace: 'retain-on-failure' },
  projects: [
    // Section 6 asks for a 360 px phone first.
    {
      name: 'mobile-chrome',
      use: { ...devices['Pixel 7'], viewport: { width: 360, height: 740 } },
    },
    { name: 'mobile-safari', use: { ...devices['iPhone 15'] } },
    {
      name: 'desktop-chrome',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
  ],
  webServer: [
    { ...server, command: apiCommand, url: `${apiOrigin}/api/events` },
    { ...server, command: webCommand, url: siteOrigin },
  ],
});
