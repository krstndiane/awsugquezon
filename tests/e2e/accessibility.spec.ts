/** WCAG 2.1 AA checks for every page and for the states people reach on them. */
import AxeBuilder from '@axe-core/playwright';
import { mockResponses } from '@cloud-quezon/contract/mocks';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { joinAndConfirm, joinAndGetToken, reset, setClock } from '../support/api.ts';
import {
  answerWith,
  button,
  checkbox,
  controlOf,
  form,
  headingNamed,
  joinInBrowser,
  labels,
  memberEntry,
  openAdmin,
  openLink,
  openMember,
  pages,
  seen,
  sitePages,
  submitButton,
} from '../support/pages.ts';
import { joinRequest } from '../support/people.ts';

test.beforeEach(() => reset());

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const summary = violations.map(({ id, help, nodes }) => ({
    id,
    help,
    where: nodes.slice(0, 5).map((node) => node.target.join(' ')),
  }));
  expect(summary).toEqual([]);
}

for (const { path } of sitePages) {
  test(`accessibility: ${path} passes the automated WCAG 2.1 AA checks`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await expectAccessible(page);
  });
}

test('accessibility: the 404 page', async ({ page }) => {
  await page.goto('/no-such-page');
  await expectAccessible(page);
});

test('accessibility: join form with errors, and the "check your email" screen', async ({
  page,
}) => {
  await page.goto('/join');
  await submitButton(page).click();
  await expect(seen(page, form.fields.fullName.errors.required)).toBeVisible();
  await expectAccessible(page);
  await joinInBrowser(page, joinRequest());
  await expectAccessible(page);
});

test('accessibility: every screen of the confirmation page', async ({ page }) => {
  const { confirm } = pages;
  const { link } = await joinAndGetToken();
  await openLink(page, link);
  await expect(button(page, confirm.ready.button)).toBeVisible();
  await expectAccessible(page);
  for (const [mock, heading] of [
    [mockResponses.confirmMember.seatReserved, confirm.seatReserved.heading],
    [mockResponses.confirmMember.waitingList, confirm.waiting.heading],
    [mockResponses.confirmMember.linkExpired, confirm.expired.heading],
  ] as const) {
    await page.unrouteAll();
    await answerWith(page, 'confirmMember', mock);
    await openLink(page, link);
    await button(page, confirm.ready.button).click();
    await expect(headingNamed(page, heading)).toBeVisible();
    await expectAccessible(page);
  }
});

test('accessibility: seat page, cancel question and result', async ({ page }) => {
  const { seat } = pages;
  const { seatLink } = await joinAndConfirm();
  await openLink(page, seatLink);
  await expect(headingNamed(page, seat.reserved.heading)).toBeVisible();
  await expectAccessible(page);
  await button(page, seat.cancel.button).click();
  await expect(seen(page, seat.cancel.confirmHeading)).toBeVisible();
  await expectAccessible(page);
  await button(page, seat.cancel.confirmButton).click();
  await expect(headingNamed(page, seat.cancelled.heading)).toBeVisible();
  await expectAccessible(page);
});

test('accessibility: expired seat link', async ({ page }) => {
  const { seatLink } = await joinAndConfirm();
  await setClock('2027-01-23T00:00:00.000Z');
  await openLink(page, seatLink);
  await expect(headingNamed(page, pages.seat.expired.heading)).toBeVisible();
  await expectAccessible(page);
});

test('accessibility: organizer page with members, and the delete question', async ({ page }) => {
  const { admin } = pages;
  const { person } = await joinAndConfirm();
  await openAdmin(page, 'lead');
  await expect(memberEntry(page, person.fullName)).toBeVisible();
  await expectAccessible(page);
  const entry = await openMember(page, person.fullName);
  await expect(entry.getByText(person.email)).toBeVisible();
  await expectAccessible(page);
  await entry.getByRole('button', { name: admin.delete.button }).click();
  await expect(seen(page, admin.delete.heading)).toBeVisible();
  await expectAccessible(page);
});

// Safari reaches links with Option+Tab unless a person changes a setting.
const tabKey = (browserName: string) => (browserName === 'webkit' ? 'Alt+Tab' : 'Tab');

interface Stop {
  name: string;
  visible: boolean;
  onScreen: boolean;
}

/** Presses Tab through the page and describes where the focus lands each time. */
async function tabThrough(page: Page, key: string, limit = 90): Promise<Stop[]> {
  // How each control looks without focus, to compare with how it looks when focused.
  await page.evaluate(() => {
    const look = (element: Element) => {
      const {
        outlineStyle,
        outlineWidth,
        outlineColor,
        boxShadow,
        borderColor,
        backgroundColor,
        textDecorationLine,
      } = getComputedStyle(element);
      const outline =
        outlineStyle === 'none' || outlineWidth === '0px' ? '' : outlineWidth + outlineColor;
      return [outline, boxShadow, borderColor, backgroundColor, textDecorationLine].join('|');
    };
    // A label can carry the focus ring for the control inside it.
    const all = (element: Element) =>
      [element, element.parentElement, element.nextElementSibling]
        .map((part) => (part ? look(part) : ''))
        .join('#');
    // Start from the top, also when the page has already moved the focus to a heading.
    document.body.tabIndex = -1;
    document.body.focus();
    document.body.removeAttribute('tabindex');
    const unfocused = new Map([...document.querySelectorAll('*')].map((one) => [one, all(one)]));
    Object.assign(window, { focusChanged: (one: Element) => unfocused.get(one) !== all(one) });
  });
  const stops: Stop[] = [];
  for (let press = 0; press < limit; press += 1) {
    await page.keyboard.press(key);
    await page.waitForTimeout(30);
    const stop = await page.evaluate(() => {
      const element = document.activeElement;
      if (!element || element === document.body || element === document.documentElement)
        return null;
      const seenBefore = element.hasAttribute('data-test-focused');
      element.setAttribute('data-test-focused', '');
      const box = element.getBoundingClientRect();
      const { focusChanged } = window as unknown as { focusChanged: (one: Element) => boolean };
      return {
        seenBefore,
        name: `${element.tagName.toLowerCase()} ${element.getAttribute('name') ?? element.textContent?.trim().slice(0, 40)}`,
        visible: focusChanged(element),
        onScreen:
          box.width > 1 &&
          box.height > 1 &&
          box.bottom > 0 &&
          box.top < innerHeight &&
          box.right > 0,
      };
    });
    if (!stop || stop.seenBefore) break;
    stops.push(stop);
  }
  return stops;
}

for (const { path } of sitePages) {
  test(`keyboard: ${path} shows where the focus is at every step`, async ({
    page,
    browserName,
  }) => {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    const stops = await tabThrough(page, tabKey(browserName));
    expect(stops.length).toBeGreaterThan(2);
    expect(
      stops.filter((stop) => !stop.visible).map(({ name }) => name),
      'no visible focus',
    ).toEqual([]);
    expect(
      stops.filter((stop) => !stop.onScreen).map(({ name }) => name),
      'focus is hidden',
    ).toEqual([]);
  });
}

/** Presses Tab until `goal` has the focus. */
async function tabTo(page: Page, key: string, goal: Locator, limit = 60): Promise<void> {
  for (let press = 0; press < limit; press += 1) {
    await page.keyboard.press(key);
    if (await goal.evaluate((element) => element === document.activeElement)) return;
  }
  throw new Error(`The keyboard does not reach ${String(goal)}`);
}

// The home page has no header, because its first screen shows only four things (brief, section 1).
for (const path of [...sitePages.map((page) => page.path), '/no-such-page']) {
  if (path === '/') continue;
  test(`keyboard: ${path} starts with a skip link to the main content`, async ({
    page,
    browserName,
  }) => {
    const key = tabKey(browserName);
    await page.goto(path);
    await expect(page.getByRole('banner')).toBeVisible();
    await page.waitForLoadState('networkidle');
    // A page may move the focus to its result by itself, so go back to the top first.
    await page.evaluate(() => {
      document.body.tabIndex = -1;
      document.body.focus();
      document.body.removeAttribute('tabindex');
    });
    await page.keyboard.press(key);
    const skip = page.getByRole('link', { name: labels.skipToContent });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await page.keyboard.press('Enter');
    // Using it must pass the menu: the next stop is in the main content, or after it when the
    // main content has nothing to stop at.
    await page.keyboard.press(key);
    const { inHeader, focused } = await page.evaluate(() => ({
      inHeader: Boolean(document.activeElement?.closest('header, nav:not(footer nav)')),
      focused: document.activeElement !== document.body,
    }));
    expect(focused).toBe(true);
    expect(inHeader, 'the focus is still in the menu').toBe(false);
  });
}

test('keyboard: the first Tab stop on the home page is in the main content', async ({
  page,
  browserName,
}) => {
  await page.goto('/');
  await page.keyboard.press(tabKey(browserName));
  await expect(page.getByRole('main').locator(':focus')).toHaveCount(1);
});

test('keyboard: a member entry can be opened and its Delete button used', async ({
  page,
  browserName,
}) => {
  const { admin } = pages;
  const { person } = await joinAndConfirm();
  await openAdmin(page, 'technical');
  const entry = memberEntry(page, person.fullName);
  await expect(entry).toBeVisible();
  await tabTo(page, tabKey(browserName), entry.locator('summary'));
  await page.keyboard.press('Enter');
  await expect(entry.getByText(person.email)).toBeVisible();
  await tabTo(
    page,
    tabKey(browserName),
    entry.getByRole('button', { name: admin.delete.button }),
    3,
  );
  await page.keyboard.press('Enter');
  await expect(seen(page, admin.delete.heading)).toBeVisible();
});

test('keyboard: every field and the button of the join form can be reached and used', async ({
  page,
  browserName,
}) => {
  await page.goto('/join');
  await page.waitForLoadState('networkidle');
  await tabThrough(page, tabKey(browserName));
  for (const field of Object.keys(form.fields) as (keyof typeof form.fields)[]) {
    const control = await controlOf(page, field);
    await expect(control, `${field} is not reachable`).toHaveAttribute('data-test-focused');
  }
  await expect(submitButton(page)).toHaveAttribute('data-test-focused');
  await checkbox(page, 'privacyConsent').focus();
  await page.keyboard.press('Space');
  await expect(checkbox(page, 'privacyConsent')).toBeChecked();
});

test('keyboard: after a failed submission the focus moves to the problem', async ({ page }) => {
  await page.goto('/join');
  await submitButton(page).focus();
  await page.keyboard.press('Enter');
  await expect(seen(page, form.fields.fullName.errors.required)).toBeVisible();
  // Either the first wrong field or a summary of the errors.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const element = document.activeElement;
        return (
          element?.getAttribute('aria-invalid') === 'true' ||
          element?.getAttribute('role') === 'alert' ||
          Boolean(element?.querySelector('a[href^="#"], [role="alert"]')) ||
          Boolean(element?.closest('[role="alert"]'))
        );
      }),
    )
    .toBe(true);
});

test('keyboard: Escape or the Keep button closes the cancel question', async ({ page }) => {
  const { seat } = pages;
  const { seatLink } = await joinAndConfirm();
  await openLink(page, seatLink);
  await button(page, seat.cancel.button).focus();
  await page.keyboard.press('Enter');
  await expect(seen(page, seat.cancel.confirmHeading)).toBeVisible();
  await button(page, seat.cancel.keepButton).focus();
  await page.keyboard.press('Enter');
  await expect(seen(page, seat.cancel.confirmHeading)).toHaveCount(0);
  await expect(button(page, seat.cancel.button)).toBeVisible();
});

test('results are announced to screen readers', async ({ page }) => {
  // The result must land in a live region, or receive the focus.
  await joinInBrowser(page, joinRequest());
  const announced = await headingNamed(page, pages.join.success.heading).evaluate(
    (element) =>
      Boolean(element.closest('[aria-live], [role="status"], [role="alert"]')) ||
      element === document.activeElement ||
      Boolean(
        document.activeElement?.contains(element) && document.activeElement !== document.body,
      ),
  );
  expect(announced).toBe(true);
});

test('reduced motion: nothing moves for people who ask for less motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const { path } of sitePages) {
    await page.goto(path);
    const moving = await page.evaluate(() => {
      const long = (text: string) => text.split(',').some((part) => parseFloat(part) > 0.05);
      const found = document.getAnimations().map(() => 'running animation');
      for (const element of document.querySelectorAll('*')) {
        const style = getComputedStyle(element);
        if (style.animationName !== 'none' && long(style.animationDuration)) {
          found.push(`${element.tagName} animation`);
        }
        if (
          long(style.transitionDuration) &&
          /all|transform|top|left|width|height|margin/.test(style.transitionProperty)
        ) {
          found.push(`${element.tagName} transition`);
        }
        if (style.scrollBehavior === 'smooth') found.push(`${element.tagName} smooth scrolling`);
      }
      return found;
    });
    expect(moving, path).toEqual([]);
  }
});

test('text can be enlarged to 200% without losing content', async ({ page }) => {
  // 200% on a 1280 px wide window is the same as a 640 px wide one.
  await page.setViewportSize({ width: 640, height: 400 });
  for (const { path } of sitePages) {
    await page.goto(path);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
});
