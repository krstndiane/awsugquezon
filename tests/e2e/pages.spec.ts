/** What every page must be: complete, light, private and usable at every width. */
import { gzipSync } from 'node:zlib';
import { fill, labels } from '@cloud-quezon/content';
import { mockCommonErrors, mockResponses } from '@cloud-quezon/contract/mocks';
import { expect, test } from '@playwright/test';
import { eventId, joinAndConfirm, reset } from '../support/api.ts';
import {
  answerWith,
  firewallBlock,
  headingNamed,
  pages,
  publicPaths,
  seen,
  sitePages,
} from '../support/pages.ts';

test.beforeEach(() => reset());

for (const { path, title, heading } of sitePages) {
  test(`${path} has its title, one main heading, language and trademark notice`, async ({
    page,
  }) => {
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(error.message));
    page.on('request', (request) => {
      const { origin, protocol } = new URL(request.url());
      if (
        /^http/.test(protocol) &&
        origin !== new URL(page.url()).origin &&
        page.url() !== 'about:blank'
      ) {
        problems.push(`request to another site: ${origin}`);
      }
    });
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(title);
    await expect(page.locator('html')).toHaveAttribute('lang', /^en/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    if (heading) await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expect(page.getByRole('contentinfo')).toContainText(labels.footer.notice);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('body')).not.toContainText('{{');
    expect(problems).toEqual([]);
  });

  test(`${path} fits 360, 768 and 1280 px without sideways scrolling`, async ({ page }) => {
    for (const width of [360, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `at ${width} px`).toBeLessThanOrEqual(0);
    }
  });

  test(`${path} has no inline script or style, which the security policy would block`, async ({
    request,
  }) => {
    const html = await (await request.get(path)).text();
    const scripts = [...html.matchAll(/<script\b([^>]*)>/gi)]
      .map((match) => match[1]!)
      .filter(
        (attributes) =>
          !/\bsrc=/.test(attributes) && !/type="application\/(?:ld\+)?json"/.test(attributes),
      );
    expect(scripts, 'inline scripts').toEqual([]);
    expect(html.match(/<style\b[^>]*>/gi) ?? [], 'inline style elements').toEqual([]);
    const tags = html.match(/<[a-z][^>]*>/gi) ?? [];
    expect(
      tags.filter((tag) => /\s(?:style|on[a-z]+)=/i.test(tag)),
      'inline attributes',
    ).toEqual([]);
  });
}

for (const path of publicPaths) {
  test(`${path} transfers less than 200 KB on the first load`, async ({ page }) => {
    const bodies: Promise<number>[] = [];
    page.on('response', (response) => {
      const type = response.headers()['content-type'] ?? '';
      // CloudFront compresses text. Fonts and images are already compressed.
      const size = response.body().then(
        (body) => (/text|javascript|json|svg|xml/.test(type) ? gzipSync(body).length : body.length),
        () => 0,
      );
      bodies.push(size);
    });
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    const total = (await Promise.all(bodies)).reduce((sum, size) => sum + size, 0);
    expect(total).toBeGreaterThan(0);
    expect(total).toBeLessThan(200 * 1024);
  });
}

test('the first screen of the home page shows only the four things the brief lists', async ({
  page,
}) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const { home } = pages;
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: home.heading })).toBeInViewport();
  await expect(main.getByText(home.purpose)).toBeInViewport();
  await expect(main.getByText(/January 22, 2027/).first()).toBeInViewport();
  const joinButton = main.getByRole('link', { name: home.joinButton, exact: true });
  await expect(joinButton).toHaveCount(1);
  await expect(joinButton).toBeInViewport({ ratio: 1 });
  await expect(joinButton).toHaveAttribute('href', /\/join\/?$/);

  const headings = await main
    .getByRole('heading')
    .evaluateAll((elements) =>
      elements
        .filter((element) => element.getBoundingClientRect().top < window.innerHeight)
        .map((element) => element.textContent?.trim()),
    );
  const allowed = [home.heading, home.nextEvent.heading, home.nextEvent.name, pages.event.heading];
  expect(headings.filter((text) => !allowed.includes(text ?? ''))).toEqual([]);
});

test('every link inside the site leads to a page', async ({ page, request }) => {
  const checked = new Set<string>();
  for (const { path } of sitePages) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    const links = await page
      .locator('a[href]')
      .evaluateAll((anchors) => anchors.map((anchor) => (anchor as HTMLAnchorElement).href));
    for (const link of links) {
      const url = new URL(link);
      if (url.origin !== new URL(page.url()).origin || checked.has(url.pathname)) continue;
      checked.add(url.pathname);
      expect((await request.get(url.pathname)).status(), `${url.pathname} on ${path}`).toBe(200);
    }
  }
  for (const path of publicPaths.filter((path) => !['/confirm', '/seat'].includes(path))) {
    expect([...checked].map((found) => found.replace(/(.)\/$/, '$1'))).toContain(path);
  }
});

test('an unknown address answers 404 with a helpful page', async ({ page }) => {
  const response = await page.goto('/no-such-page');
  expect(response?.status()).toBe(404);
  await expect(seen(page, "We couldn't find that page.")).toBeVisible();
});

test('about names the core team and links to AWS User Group Philippines', async ({ page }) => {
  await page.goto('/about');
  for (const { name, role } of pages.about.team.members) {
    await expect(seen(page, name)).toBeVisible();
    await expect(seen(page, role)).toBeVisible();
  }
  await expect(page.locator('main a[href^="https://awsug.ph"]').first()).toBeVisible();
});

test('the privacy notice says it is a draft', async ({ page }) => {
  await page.goto('/privacy');
  await expect(seen(page, pages.privacy.status)).toBeVisible();
});

test('contact has the partner section', async ({ page }) => {
  await page.goto('/contact');
  await expect(headingNamed(page, pages.contact.partners.heading)).toBeVisible();
});

const kickoffPath = `/events/${eventId}`;
const { event: states } = labels;

test('places left are the real number', async ({ page }) => {
  await reset({ limit: 3 });
  await joinAndConfirm();
  await page.goto(kickoffPath);
  await expect(seen(page, fill(states.placesLeft, { placesLeft: 2 }))).toBeVisible();
  await joinAndConfirm();
  await page.reload();
  await expect(
    seen(page, states.onePlaceLeft)
      .or(seen(page, fill(states.placesLeft, { placesLeft: 1 })))
      .first(),
  ).toBeVisible();
});

test('a closed kickoff says so and does not offer the waiting list', async ({ page }) => {
  await reset({ status: 'CLOSED' });
  await page.goto(kickoffPath);
  await expect(
    seen(page, pages.event.states.closed).or(seen(page, states.closed)).first(),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: pages.event.register.waitingButton })).toHaveCount(0);
});

test('a full kickoff offers the waiting list', async ({ page }) => {
  await answerWith(page, 'listEvents', mockResponses.listEvents.full);
  await page.goto(kickoffPath);
  await expect(
    seen(page, pages.event.states.full).or(seen(page, states.full)).first(),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: pages.event.register.waitingButton }),
  ).toHaveAttribute('href', /\/join\/?$/);
});

for (const [name, mock] of [
  ['a server error', mockCommonErrors.serverError],
  ['a firewall block', firewallBlock],
] as const) {
  test(`${name} hides places left but keeps the kickoff details`, async ({ page }) => {
    await answerWith(page, 'listEvents', mock);
    await page.goto(kickoffPath);
    await expect(
      seen(page, states.placesUnavailable).or(seen(page, pages.event.states.error)).first(),
    ).toBeVisible();
    await expect(seen(page, /January 22, 2027/)).toBeVisible();
  });
}

test('venue and time say TBA until they are decided', async ({ page }) => {
  await page.goto(kickoffPath);
  await expect(page.getByRole('main').getByText(labels.tba).first()).toBeVisible();
});
