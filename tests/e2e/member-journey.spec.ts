/** A member's way through the website, with the real API and the saved emails. */
import { mockResponses } from '@cloud-quezon/contract/mocks';
import { expect, test } from '@playwright/test';
import {
  joinAndConfirm,
  joinAndGetToken,
  listMembers,
  memberByEmail,
  reset,
  seatList,
  setClock,
  start,
  viewSeat,
} from '../support/api.ts';
import { linkFrom, waitForMail } from '../support/mail.ts';
import {
  answerWith,
  button,
  headingNamed,
  joinInBrowser,
  openLink,
  pages,
  recordChanges,
  seen,
} from '../support/pages.ts';
import { joinRequest } from '../support/people.ts';

const { confirm, seat } = pages;

test.beforeEach(() => reset());

test('full journey: join, confirm, get a seat, cancel, and the next person is promoted', async ({
  page,
  browser,
}) => {
  await reset({ limit: 1 });

  await test.step('the first person joins and gets the only seat', async () => {
    const first = joinRequest({ fullName: 'Amihan Peñaflor' });
    await joinInBrowser(page, first);
    await openLink(page, linkFrom(await waitForMail(first.email, 'confirmMembership')));
    await button(page, confirm.ready.button).click();
    await expect(headingNamed(page, confirm.seatReserved.heading)).toBeVisible();
    await openLink(page, linkFrom(await waitForMail(first.email, 'seatReserved')));
    await expect(headingNamed(page, seat.reserved.heading)).toBeVisible();
  });

  // Someone else, on another device.
  const other = await browser.newContext();
  const theirPage = await other.newPage();
  const second = joinRequest({ fullName: 'Isagani Halimbawa' });

  await test.step('the second person joins and waits', async () => {
    await joinInBrowser(theirPage, second);
    await openLink(theirPage, linkFrom(await waitForMail(second.email, 'confirmMembership')));
    await button(theirPage, confirm.ready.button).click();
    await expect(headingNamed(theirPage, confirm.waiting.heading)).toBeVisible();
    await openLink(theirPage, linkFrom(await waitForMail(second.email, 'waitingList')));
    await expect(headingNamed(theirPage, seat.waiting.heading)).toBeVisible();
  });

  await test.step('the first person cancels', async () => {
    await button(page, seat.cancel.button).click();
    await button(page, seat.cancel.confirmButton).click();
    await expect(headingNamed(page, seat.cancelled.heading)).toBeVisible();
  });

  await test.step('the second person gets the seat', async () => {
    await openLink(theirPage, linkFrom(await waitForMail(second.email, 'seatAvailable')));
    await expect(headingNamed(theirPage, seat.reserved.heading)).toBeVisible();
    const { reserved, waiting } = await seatList();
    expect(reserved.map(({ email }) => email)).toEqual([second.email]);
    expect(waiting).toEqual([]);
  });
  await other.close();
});

test('rule 7: opening the confirmation link changes nothing until the button is pressed', async ({
  page,
}) => {
  const { person, link } = await joinAndGetToken();
  const changes = recordChanges(page);
  await openLink(page, link);
  await expect(button(page, confirm.ready.button)).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1000);
  expect(changes).toEqual([]);
  expect((await memberByEmail(person.email)).status).toBe('PENDING');

  await button(page, confirm.ready.button).click();
  await expect(headingNamed(page, confirm.seatReserved.heading)).toBeVisible();
  expect(changes).toEqual(['POST /api/members/confirm']);
});

test('rule 7: opening the seat link, or asking to cancel and changing your mind, keeps the seat', async ({
  page,
}) => {
  const { seatLink, seatToken } = await joinAndConfirm();
  const changes = recordChanges(page);
  await openLink(page, seatLink);
  await expect(headingNamed(page, seat.reserved.heading)).toBeVisible();
  await button(page, seat.cancel.button).click();
  await button(page, seat.cancel.keepButton).click();
  await expect(headingNamed(page, seat.reserved.heading)).toBeVisible();
  expect(changes).toEqual([]);
  expect((await viewSeat(seatToken)).status).toBe('RESERVED');
});

for (const kind of ['confirm', 'seat'] as const) {
  test(`the ${kind} page removes the token from the address bar and the history`, async ({
    page,
  }) => {
    const { confirmToken, seatToken, seatLink } = await joinAndConfirm();
    const token = kind === 'confirm' ? confirmToken : seatToken;
    const link =
      kind === 'confirm' ? seatLink.replace(/seat(\/?)#.*/, `confirm$1#token=${token}`) : seatLink;
    const requested: string[] = [];
    page.on('request', (request) => requested.push(request.url()));
    await openLink(page, link);
    await expect
      .poll(() => page.evaluate(() => location.href), { message: 'token still in the address' })
      .not.toContain(token);
    await page.waitForLoadState('networkidle');
    expect(requested.filter((url) => new URL(url).search.includes(token))).toEqual([]);
    await page.goto('/about');
    await page.goBack();
    expect(page.url()).not.toContain(token);
  });
}

test('someone who does not want a kickoff seat becomes a member without one', async ({ page }) => {
  const person = joinRequest({ attendKickoff: false });
  await joinInBrowser(page, person);
  await openLink(page, linkFrom(await waitForMail(person.email, 'confirmMembership')));
  await button(page, confirm.ready.button).click();
  await expect(headingNamed(page, confirm.confirmed.heading)).toBeVisible();
  expect((await listMembers()).confirmedTotal).toBe(1);
  expect((await seatList()).reserved).toEqual([]);
});

test('opening a used confirmation link says the email is already confirmed', async ({ page }) => {
  const { person, link } = await joinAndGetToken();
  for (const heading of [confirm.seatReserved.heading, confirm.alreadyConfirmed.heading]) {
    await openLink(page, link);
    await button(page, confirm.ready.button).click();
    await expect(headingNamed(page, heading)).toBeVisible();
  }
  expect((await seatList()).reserved.map(({ email }) => email)).toEqual([person.email]);
});

test('an expired confirmation link leads back to the form', async ({ page }) => {
  const { link } = await joinAndGetToken();
  await setClock(new Date(start.getTime() + 7 * 24 * 3600_000 + 60_000));
  await openLink(page, link);
  await button(page, confirm.ready.button).click();
  await expect(headingNamed(page, confirm.expired.heading)).toBeVisible();
  const { button: name } = confirm.expired;
  await page.getByRole('link', { name }).or(page.getByRole('button', { name })).click();
  await expect(page).toHaveURL(/\/join\/?$/);
});

test('an expired seat link says so', async ({ page }) => {
  const { seatLink } = await joinAndConfirm();
  await setClock('2027-01-23T00:00:00.000Z');
  await openLink(page, seatLink);
  await expect(headingNamed(page, seat.expired.heading)).toBeVisible();
  await expect(button(page, seat.cancel.button)).toHaveCount(0);
});

for (const address of ['/confirm', '/confirm#token=damaged', '/seat', '/seat#token=damaged']) {
  test(`${address} explains that the link does not work`, async ({ page }) => {
    await page.goto(address);
    await expect(headingNamed(page, confirm.invalid.heading)).toBeVisible();
  });
}

test('leaving the waiting list', async ({ page }) => {
  await reset({ limit: 1 });
  await joinAndConfirm();
  const { seatLink } = await joinAndConfirm();
  await openLink(page, seatLink);
  await button(page, seat.cancel.waitingButton).click();
  await button(page, seat.cancel.confirmButton).click();
  await expect(headingNamed(page, seat.cancelled.heading)).toBeVisible();
  const { reserved, waiting } = await seatList();
  expect([reserved.length, waiting.length]).toEqual([1, 0]);
});

test('a seat cancelled earlier is shown as cancelled', async ({ page }) => {
  const { seatLink } = await joinAndConfirm();
  await answerWith(page, 'viewSeat', mockResponses.viewSeat.cancelled);
  await openLink(page, seatLink);
  await expect(headingNamed(page, seat.cancelled.heading)).toBeVisible();
  await expect(button(page, seat.cancel.button)).toHaveCount(0);
});

test('double tapping the confirm and cancel buttons sends one request each', async ({ page }) => {
  const { person, link } = await joinAndGetToken();
  const changes = recordChanges(page);
  await openLink(page, link);
  await button(page, confirm.ready.button).dblclick();
  await expect(headingNamed(page, confirm.seatReserved.heading)).toBeVisible();
  await openLink(page, linkFrom(await waitForMail(person.email, 'seatReserved')));
  await button(page, seat.cancel.button).click();
  await button(page, seat.cancel.confirmButton).dblclick();
  await expect(headingNamed(page, seat.cancelled.heading)).toBeVisible();
  expect(changes).toEqual(['POST /api/members/confirm', 'POST /api/registrations/cancel']);
});

test('a failure while confirming can be tried again', async ({ page }) => {
  const { link } = await joinAndGetToken();
  await page.route('**/api/members/confirm', (route) => route.abort(), { times: 1 });
  await openLink(page, link);
  await button(page, confirm.ready.button).click();
  await expect(seen(page, confirm.error.heading)).toBeVisible();
  await page
    .getByRole('button', { name: /try again|confirm my email/i })
    .filter({ visible: true })
    .click();
  await expect(headingNamed(page, confirm.seatReserved.heading)).toBeVisible();
});
