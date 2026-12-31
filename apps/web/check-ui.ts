// pnpm check:ui exercises dist with intercepted fixtures, then starts a mock dev server.
import { checkNavigation } from './check-navigation.ts';
import { pages } from '@cloud-quezon/content/pages';
import { errors, labels, form } from '@cloud-quezon/content';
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
const server =
  process.env.MOCK_API === '1' && !built
    ? await (await import('astro')).dev({ logLevel: 'silent' })
    : undefined;
const browser = await chromium.launch({
  // The 3D home page needs the graphics chip; without one it runs, but very slowly
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu'],
});
const failures: string[] = [];
const folder = '.local/screens';
mkdirSync(folder, { recursive: true });
try {
  for (const width of process.env.WIDTH ? [Number(process.env.WIDTH)] : [360, 768, 1280]) {
    for (const path of [
      '/',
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
      await page.addInitScript(() =>
        document.addEventListener('securitypolicyviolation', (e) => {
          if (e.blockedURI === 'eval') document.documentElement.dataset.cspEval = 'blocked';
        }),
      );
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
                    : file.endsWith('.webp')
                      ? 'image/webp'
                      : file.endsWith('.png')
                        ? 'image/png'
                        : 'text/html';
          bytes += /woff2|webp|png/.test(type) ? body.length : gzipSync(body).length;
          await route.fulfill({
            body,
            contentType: type,
            headers: { 'Content-Security-Policy': "default-src 'self'" },
          });
        });
      if (built && width === 360 && ['/confirm', '/seat'].includes(path)) {
        await page.route(/\/(contract|src)\.[^/]+\.js$/, (route) => route.abort(), { times: 1 });
        await page.goto(path + '#token=' + mockToken);
        await expect(page.locator('#action')).toHaveText(labels.actions.retry);
        await page.locator('#action').press('Enter');
        await expect(page.locator('#action')).not.toHaveText(labels.actions.retry);
        await expect(page.locator('#action')).toBeVisible();
        assert.equal(new URL(page.url()).hash, '');
        await page.goto('about:blank');
        bytes = 0;
      }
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
      if (built) await expect(page.locator('html')).not.toHaveAttribute('data-csp-eval', 'blocked');
      const result = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      for (const v of result.violations)
        failures.push(prefix + ' ' + v.id + ' ' + v.nodes.map((n) => n.target.join(' ')).join(','));
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      if (overflow) failures.push(prefix + ' overflow');
      await page.screenshot({
        path: folder + '/' + width + '-' + (path.slice(1).replaceAll('/', '-') || 'home') + '.png',
        // The story scrolls through 17 screens, more than one picture can hold
        fullPage: path !== '/',
      });
      if (width === 360 && path === '/') {
        await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
        assert.ok(
          await page.locator('footer a').evaluateAll((links) =>
            links.every((link) => {
              const range = document.createRange();
              range.selectNodeContents(link);
              return range.getClientRects().length === 1;
            }),
          ),
        );
        await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
      }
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
      // Dia chose the 3D home page knowing it is heavier (2027-01-01); it loads after the first picture
      if (bytes > (path === '/' ? 280000 : 200000)) failures.push(prefix + ' over budget');
      await context.close();
    }
  }
  if (!built) {
    const navigation = await browser.newPage({ baseURL });
    await checkNavigation(navigation);
    await navigation.close();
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
      else if ((await control.count()) > 1)
        await page.locator('[name=' + name + '][value=' + String(value) + ']').press('Space');
      else if ((await control.evaluate((e) => e.tagName)) === 'SELECT')
        await control.selectOption(String(value));
      else await control.fill(String(value));
    }
    await scenario('validationError');
    await press('#submit');
    await expect(page.locator('#email-error')).not.toBeEmpty();
    await expect(page.locator('#email')).toHaveValue(mockJoinRequest.email);
    const joinGate = Promise.withResolvers<void>();
    await page.route(
      '**/api/members',
      async (route) => {
        await joinGate.promise;
        await route.fulfill({ status: 413, body: '' });
      },
      { times: 1 },
    );
    await press('#submit');
    await expect(page.locator('#progress')).toHaveText(form.submitting);
    joinGate.resolve();
    await expect(page.locator('#problem')).toHaveText(pages.join.error);
    await page.route(
      '**/api/members',
      (route) =>
        route.fulfill({
          status: 400,
          json: {
            error: {
              code: 'VALIDATION_FAILED',
              message: 'invalid',
              fields: { website: 'invalid' },
            },
          },
        }),
      { times: 1 },
    );
    await press('#submit');
    await expect(page.locator('#problem')).toHaveText(pages.join.error);
    await scenario('accepted');
    await press('#submit');
    await expect(page.locator('#success')).toBeVisible();
    await scenario('full');
    await page.goto('/events/kickoff-2027');
    await expect(page.locator('#registerLink')).toContainText('waiting');
    await scenario('closed');
    for (const [url, text] of [
      ['/events', labels.event.closed],
      ['/events/kickoff-2027', pages.event.states.closed],
      ['/join', pages.join.kickoffClosed],
    ] as const) {
      await page.goto(url);
      await expect(page.locator('#places')).toHaveText(text);
    }
    await scenario('detailsDecided');
    await page.goto('/events');
    await expect(page.locator('#time')).toHaveText('1:00 PM');
    await scenario('serverError');
    await page.goto('/events/kickoff-2027');
    for (const selector of ['#venue', '#time'])
      await expect(page.locator(selector)).toHaveText(pages.event.states.error);
    await scenario('waitingList');
    await page.goto('/confirm#token=' + mockToken);
    await expect(page.locator('#action')).toBeVisible();
    assert.equal(new URL(page.url()).hash, '');
    await page.reload();
    await expect(page.locator('#action')).toBeVisible();
    await press('#action');
    await expect(page.locator('h1')).toContainText('waiting');
    await page.goto('/contact');
    await page.goBack();
    await expect(page.locator('#action')).toBeVisible();
    await scenario('alreadyConfirmed');
    await press('#action');
    await expect(page.locator('h1')).toHaveText(pages.confirm.alreadyConfirmed.heading);
    await scenario('waitingList');
    await page.goto('/seat#token=' + mockToken);
    await expect(page.locator('#action')).toBeVisible();
    assert.equal(new URL(page.url()).hash, '');
    await page.reload();
    await expect(page.locator('#action')).toBeVisible();
    await page.route('**/api/registrations/cancel', (route) => route.abort(), { times: 1 });
    await press('#action');
    await press('dialog button[value=yes]');
    await expect(page.locator('h1')).toHaveText(pages.seat.cancel.error);
    await expect(page.locator('#info')).toHaveText(errors.network);
    await press('#action');
    await expect(page.locator('h1')).toHaveText(pages.seat.waiting.heading);
    await press('#action');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page.locator('h1')).toContainText('cancelled');
    await scenario('linkExpired');
    await page.goto('/seat#token=' + mockToken);
    await expect(page.locator('h1')).toContainText('expired');
    await page.reload();
    await expect(page.locator('h1')).toHaveText(pages.seat.invalid.heading);
    await page.goto('/confirm');
    await expect(page.locator('#action')).toBeVisible();
    await scenario('linkInvalid');
    await press('#action');
    await expect(page.locator('h1')).toHaveText(pages.confirm.invalid.heading);
    await page.reload();
    await expect(page.locator('h1')).toHaveText(pages.confirm.invalid.heading);
    await scenario('open');
    const memberGate = Promise.withResolvers<void>();
    await page.route(
      /\/api\/admin\/members\??$/,
      async (route) => {
        await memberGate.promise;
        await route.fulfill({
          json: { ...mockResponses.listMembers.empty.body, nextCursor: 'next' },
        });
      },
      { times: 1 },
    );
    await page.goto('/admin');
    await press('#in');
    await expect(page.locator('#status')).toHaveText(pages.admin.members.loading);
    memberGate.resolve();
    await expect(page.locator('summary')).toHaveCount(1);
    await expect(page.locator('#lists')).toBeVisible();
    await expect(page.locator('#membersHeading')).toBeFocused();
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
    await expect(page.locator('#csv')).toBeFocused();
    await page.locator('summary').first().press('Enter');
    await page.locator('details button').first().press('Enter');
    await press('dialog button[value=yes]');
    await expect(page.locator('#status')).toContainText('deleted');
    await expect(page.locator('#status')).toBeFocused();
  }
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
  await server?.stop();
}
