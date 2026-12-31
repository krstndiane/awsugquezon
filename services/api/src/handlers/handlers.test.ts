import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SettingName } from '../settings.ts';

const http: SettingName[] = ['TABLE_NAME', 'ORIGIN_VERIFY_SECRET'];
const mail: SettingName[] = ['SITE_ORIGIN', 'MAIL_FROM', 'CONTACT_EMAIL', 'SES_CONFIGURATION_SET'];

/** Keep in step with the table in README.md. */
const settings: Record<string, SettingName[]> = {
  join: [...http, ...mail],
  confirm: [...http, ...mail],
  events: http,
  seat: [...http, ...mail],
  'admin-read': http,
  'admin-export': http,
  'admin-delete': [...http, ...mail],
  cleanup: ['TABLE_NAME', ...mail],
};

const load = (name: string) =>
  import(/* @vite-ignore */ `./${name}.ts`) as Promise<{
    handler: (event: unknown) => Promise<{ statusCode: number }>;
  }>;

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('AWS_REGION', 'local');
});
afterEach(() => void vi.unstubAllEnvs());

test('there is one file per function', () => {
  const files = readdirSync(import.meta.dirname).filter((name) => !name.endsWith('.test.ts'));
  expect(files.sort()).toEqual(
    Object.keys(settings)
      .map((name) => `${name}.ts`)
      .sort(),
  );
});

test.each(Object.entries(settings))('%s needs exactly its settings', async (name, needed) => {
  for (const setting of needed) vi.stubEnv(setting, 'https://example.org');
  const { handler } = await load(name);
  expect(handler).toBeTypeOf('function');
  if (name !== 'cleanup') {
    const event = { headers: {}, requestContext: { http: { method: 'GET', path: '/' } } };
    expect((await handler(event)).statusCode).toBe(403);
  }
  for (const missing of needed) {
    vi.resetModules();
    vi.stubEnv(missing, '');
    await expect(load(name)).rejects.toThrow(`Missing setting ${missing}`);
    vi.stubEnv(missing, 'https://example.org');
  }
});

test('nothing that ships to Lambda imports the local tools', () => {
  const src = path.resolve(import.meta.dirname, '..');
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter(
    (name) => name.endsWith('.ts') && !name.endsWith('.test.ts'),
  );
  expect(files.length).toBeGreaterThan(20);
  for (const file of files) {
    expect(readFileSync(path.join(src, file), 'utf8')).not.toMatch(/\/local\/|__local|ScanCommand/);
  }
});
