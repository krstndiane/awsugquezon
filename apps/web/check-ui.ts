// Run with node check-ui.ts against dev:mock. Set BUILT=1 for dist with intercepted contract fixtures.
import { chromium, expect } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import {
  mockToken,
  mockResponses,
  mockJoinRequest,
  type MockResponse,
} from '@cloud-quezon/contract/mocks';
import { routes } from '@cloud-quezon/contract';
import { readFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import assert from 'node:assert/strict';
const built = Boolean(process.env.BUILT);
const baseURL = 'http://127.0.0.1:' + (process.env.WEB_PORT || 4399);
const browser = await chromium.launch();
const failures: string[] = [];
const folder = '.local/screens';
mkdirSync(folder, { recursive: true });
try {
  for (const width of [360, 768, 1280]) {
    for (const path of [
      '/',
      '/about',
      '/events',
      '/events/kickoff-2027',
      '/contact',
      '/privacy',
      '/join',
      '/seat',
      '/confirm',
      '/admin',
      '/404.html',
    ]) {
      const context = await browser.newContext({
        baseURL,
        viewport: { width, height: width === 768 ? 1024 : 800 },
      });
      const page = await context.newPage();
      page.on('pageerror', () => failures.push(path + ' browser exception'));
      let bytes = 0;
      if (built)
        await page.route('**/*', async (route) => {
          const pathname = new URL(route.request().url()).pathname;
          const key = Object.keys(routes).find(
            (k) => routes[k as keyof typeof routes].path === pathname,
          ) as keyof typeof routes | undefined;
          const file =
            pathname === '/'
              ? '/index.html'
              : pathname.includes('.')
                ? pathname
                : pathname + '/index.html';
          const body = key
            ? Buffer.from(JSON.stringify(Object.values<MockResponse>(mockResponses[key])[0]!.body))
            : readFileSync('dist' + file);
          const type = key
            ? 'application/json'
            : file.endsWith('.css')
              ? 'text/css'
              : file.endsWith('.js')
                ? 'text/javascript'
                : file.endsWith('.svg')
                  ? 'image/svg+xml'
                  : file.endsWith('.woff2')
                    ? 'font/woff2'
                    : 'text/html';
          bytes += type === 'font/woff2' ? body.length : gzipSync(body).length;
          await route.fulfill({
            body,
            contentType: type,
            headers: { 'Content-Security-Policy': "default-src 'self'" },
          });
        });
      const suffix = ['/confirm', '/seat'].includes(path)
        ? '#token=' + mockToken
        : path === '/admin'
          ? '?as=lead'
          : '';
      await page.goto(path + suffix, { waitUntil: 'networkidle' });
      if (path === '/admin' && !built) {
        await page.locator('#in').press('Enter');
        await page.locator('#lists').waitFor();
        await page.locator('summary').first().press('Enter');
      }
      if (path === '/seat' || path === '/confirm')
        await expect(page.locator('#action')).toBeVisible();
      if (path === '/join') await expect(page.locator('#submit')).toBeEnabled();
      if (path === '/events') await expect(page.locator('#places')).toContainText('37');
      const prefix = width + ' ' + path;
      const result = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      for (const v of result.violations)
        failures.push(prefix + ' ' + v.id + ' ' + v.nodes.map((n) => n.target.join(' ')).join(','));
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      if (overflow) failures.push(prefix + ' overflow');
      await page.screenshot({
        path: folder + '/' + width + '-' + (path.slice(1).replaceAll('/', '-') || 'home') + '.png',
        fullPage: true,
      });
      let tabs = 0;
      for (; tabs < 60; tabs++) {
        await page.keyboard.press('Tab');
        const focus = await page.evaluate(() => {
          const active = document.activeElement!;
          return [
            active.tagName,
            getComputedStyle(active).outlineStyle,
            active.getBoundingClientRect().width,
          ];
        });
        if (focus[0] === 'BODY') break;
        if (focus[1] === 'none' || !focus[2]) failures.push(prefix + ' invisible ' + focus[0]);
      }
      if (!tabs || tabs === 60) failures.push(prefix + ' tab cycle');
      console.log(prefix, tabs, built ? bytes : '');
      if (bytes > 200000) failures.push(prefix + ' over budget');
      await context.close();
    }
  }
  if (!built) {
    const page = await browser.newPage({ baseURL });
    const scenario = async (value: string) =>
      page.context().addCookies([{ url: baseURL, name: 'mock', value }]);
    const press = async (selector: string) => page.locator(selector).press('Enter');
    await page.goto('/join');
    await expect(page.locator('#submit')).toBeEnabled();
    await press('#submit');
    await expect(page.locator('#fullName')).toBeFocused();
    for (const [name, value] of Object.entries(mockJoinRequest)) {
      const control = page.locator('[name=' + name + ']');
      if (typeof value === 'boolean')
        await (
          (await control.count()) === 2
            ? page.locator('[name=' + name + '][value=' + String(value) + ']')
            : control
        ).press('Space');
      else if ((await control.evaluate((e) => e.tagName)) === 'SELECT')
        await control.selectOption(String(value));
      else await control.fill(String(value));
    }
    await scenario('validationError');
    await press('#submit');
    await expect(page.locator('#email-error')).not.toBeEmpty();
    await expect(page.locator('#email')).toHaveValue(mockJoinRequest.email);
    await scenario('accepted');
    await press('#submit');
    await expect(page.locator('#success')).toBeVisible();
    await scenario('full');
    await page.goto('/events/kickoff-2027');
    await expect(page.locator('#registerLink')).toContainText('waiting');
    await scenario('waitingList');
    await page.goto('/confirm#token=' + mockToken);
    await expect(page.locator('#action')).toBeVisible();
    assert.equal(new URL(page.url()).hash, '');
    await press('#action');
    await expect(page.locator('h1')).toContainText('waiting');
    await page.goto('/seat#token=' + mockToken);
    await expect(page.locator('#action')).toBeVisible();
    assert.equal(new URL(page.url()).hash, '');
    await press('#action');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page.locator('h1')).toContainText('cancelled');
    await scenario('linkExpired');
    await page.goto('/seat#token=' + mockToken);
    await expect(page.locator('h1')).toContainText('expired');
    await scenario('open');
    await page.goto('/admin');
    await press('#in');
    await expect(page.locator('#lists')).toBeVisible();
    await expect(page.locator('#csv')).toBeHidden();
    await page.goto('/admin?as=lead');
    await press('#in');
    await expect(page.locator('#lists')).toBeVisible();
    await press('#next');
    await expect(page.locator('summary')).toHaveCount(1);
    await press('#prev');
    await expect(page.locator('summary')).toHaveCount(2);
    await page.locator('select').selectOption('PENDING');
    const filter = page.waitForRequest((r) => r.url().includes('status=PENDING'));
    await press('#filters button:first-child');
    await filter;
    await expect(page.locator('#csv')).toBeEnabled();
    const download = page.waitForEvent('download');
    await press('#csv');
    assert.equal((await download).suggestedFilename(), 'members.csv');
    await page.locator('summary').first().press('Enter');
    await page.locator('details button').first().press('Enter');
    await press('dialog button[value=yes]');
    await expect(page.locator('#status')).toContainText('deleted');
  }
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}
