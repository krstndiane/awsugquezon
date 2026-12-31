/** The organizer page. What the API itself refuses is proven in integration/access.test.ts. */
import { readFile } from 'node:fs/promises';
import { fill } from '@cloud-quezon/content';
import { mockResponses } from '@cloud-quezon/contract/mocks';
import { expect, test } from '@playwright/test';
import {
  allMembers,
  inBatches,
  join,
  joinAndConfirm,
  joinAndGetToken,
  reset,
  setClock,
} from '../support/api.ts';
import {
  answerWith,
  button,
  errors,
  firewallBlock,
  headingNamed,
  memberEntry,
  openAdmin,
  openAdminWithoutRole,
  openMember,
  pages,
  seen,
} from '../support/pages.ts';

const { admin } = pages;

test.beforeEach(() => reset());

test('a signed-out visitor sees the sign-in button and no member data', async ({ page }) => {
  const { person } = await joinAndConfirm();
  const answers: number[] = [];
  page.on('response', (response) => {
    if (response.url().includes('/api/admin/')) answers.push(response.status());
  });
  await page.goto('/admin');
  await expect(button(page, admin.signedOut.button)).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.getByText(person.email)).toHaveCount(0);
  await expect(button(page, admin.export.button)).toHaveCount(0);
  await expect(button(page, admin.delete.button)).toHaveCount(0);
  expect(answers.filter((status) => status < 400)).toEqual([]);
});

test('an account without a role is told it has no access', async ({ page }) => {
  const { person } = await joinAndConfirm();
  await openAdminWithoutRole(page);
  await expect(seen(page, admin.forbidden).or(seen(page, errors.forbidden)).first()).toBeVisible();
  await expect(page.getByText(person.email)).toHaveCount(0);
});

test('organizer journey: read the members, filter them and read the seat list', async ({
  page,
}) => {
  await reset({ limit: 1 });
  const seated = await joinAndConfirm({ fullName: 'Amihan Peñaflor' });
  const waiting = await joinAndConfirm({ fullName: 'Isagani Halimbawa' });
  const pending = await joinAndGetToken({ fullName: 'Tala Di-Totoo' });
  await openAdmin(page, 'organizer');

  for (const { person } of [seated, waiting, pending]) {
    const entry = await openMember(page, person.fullName);
    for (const text of [person.email, person.organization, 'Lucena City']) {
      await expect(entry.getByText(text)).toBeVisible();
    }
  }
  const count = fill(admin.seats.count, { placesTaken: 1, limit: 1 });
  await expect(headingNamed(page, admin.seats.heading)).toBeVisible();
  await expect(seen(page, count)).toBeVisible();

  await page
    .getByRole('combobox', { name: admin.filters.status })
    .selectOption({ label: admin.members.statuses.PENDING });
  await button(page, admin.filters.apply).click();
  await expect(page.getByRole('button', { name: admin.filters.clear })).toBeVisible();
  await expect(memberEntry(page, seated.person.fullName)).toHaveCount(0);
  await expect(memberEntry(page, waiting.person.fullName)).toHaveCount(0);
  await expect(memberEntry(page, pending.person.fullName)).toBeVisible();

  await button(page, admin.filters.clear).click();
  await expect(memberEntry(page, seated.person.fullName)).toBeVisible();
});

test('the date filter uses Philippine days, and no match says so', async ({ page }) => {
  await setClock('2027-01-09T16:01:00.000Z'); // January 10 in the Philippines
  const person = await join({ attendKickoff: false });
  await openAdmin(page, 'organizer');
  await expect(memberEntry(page, person.fullName)).toBeVisible();
  await page.getByLabel(admin.filters.to).fill('2027-01-09');
  await button(page, admin.filters.apply).click();
  await expect(seen(page, admin.members.noResults)).toBeVisible();
  await expect(memberEntry(page, person.fullName)).toHaveCount(0);
});

test('paging forward and back shows every member', async ({ page }) => {
  // More than the contract's largest page, so there is a second page whatever size the site uses.
  await inBatches(
    Array.from({ length: 101 }, () => ({ attendKickoff: false })),
    20,
    join,
  );
  const members = (await allMembers()).map(({ fullName }) => fullName);
  expect(new Set(members).size).toBe(101);
  await openAdmin(page, 'organizer');
  const summaries = page.locator('main details summary');
  /** The names on this page, in order. "Filters" may be a closed box too, but is not a member. */
  const shown = async () => {
    const texts = await summaries.allInnerTexts();
    return texts.flatMap((text) => /Sinag Halimbawa \d+/.exec(text)?.[0] ?? []);
  };
  await expect(memberEntry(page, members[0]!)).toBeVisible();
  const first = await shown();
  const seenNames = [...first];
  while (seenNames.length < members.length) {
    const upcoming = members[seenNames.length]!;
    await button(page, admin.paging.next).click();
    await expect(memberEntry(page, upcoming)).toBeVisible();
    seenNames.push(...(await shown()));
  }
  expect(seenNames).toEqual(members);
  await expect(page.getByRole('button', { name: admin.paging.next, disabled: false })).toHaveCount(
    0,
  );

  const back = members[seenNames.length - (await shown()).length - 1]!;
  await button(page, admin.paging.previous).click();
  await expect(memberEntry(page, back)).toBeVisible();
  await expect(memberEntry(page, members.at(-1)!)).toHaveCount(0);
});

test('a role that may not export or delete does not see those buttons', async ({ page }) => {
  const { person } = await joinAndConfirm();
  await openAdmin(page, 'organizer');
  // Opened, because a closed entry would hide the Delete button from everyone.
  const entry = await openMember(page, person.fullName);
  await expect(entry.getByText(person.email)).toBeVisible();
  await expect(button(page, admin.export.button)).toHaveCount(0);
  await expect(page.getByRole('button', { name: admin.delete.button })).toHaveCount(0);
});

test('lead downloads the CSV file', async ({ page }) => {
  const { person } = await joinAndConfirm({ fullName: 'Niña Peñaflor' });
  await openAdmin(page, 'lead');
  await expect(seen(page, admin.export.note)).toBeVisible();
  const downloading = page.waitForEvent('download');
  await button(page, admin.export.button).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  const text = await readFile(await download.path(), 'utf8');
  expect(text).toContain(person.email);
  expect(text).toContain('Niña Peñaflor');
});

test('technical deletes a member after confirming, and the seat goes to the next person', async ({
  page,
}) => {
  await reset({ limit: 1 });
  const leaving = await joinAndConfirm({ fullName: 'Amihan Peñaflor' });
  const next = await joinAndConfirm();
  await openAdmin(page, 'technical');
  const entry = await openMember(page, 'Amihan Peñaflor');
  await expect(entry.getByText(leaving.person.email)).toBeVisible();
  await entry.getByRole('button', { name: admin.delete.button }).click();
  await expect(seen(page, admin.delete.heading)).toBeVisible();
  await expect(seen(page, fill(admin.delete.text, { fullName: 'Amihan Peñaflor' }))).toBeVisible();
  expect(await allMembers()).toHaveLength(2);

  await button(page, admin.delete.confirmButton).click();

  await expect(seen(page, admin.delete.success)).toBeVisible();
  await expect(page.getByText(leaving.person.email)).toHaveCount(0);
  expect((await allMembers()).map(({ email }) => email)).toEqual([next.person.email]);
});

test('signing out hides the member list, also after going back', async ({ page }) => {
  const { person } = await joinAndConfirm();
  await openAdmin(page, 'lead');
  await expect(seen(page, person.email)).toBeVisible();
  await button(page, admin.signOut).click();
  await expect(button(page, admin.signedOut.button)).toBeVisible();
  await expect(page.getByText(person.email)).toHaveCount(0);
  await page.goto('/about');
  await page.goBack();
  await expect(page.getByText(person.email)).toHaveCount(0);
});

test('an ended session asks the organizer to sign in again', async ({ page }) => {
  await answerWith(page, 'listMembers', mockResponses.listMembers.signedOut);
  await page.goto('/admin?as=lead');
  await button(page, admin.signedOut.button).click();
  await expect(
    seen(page, admin.sessionExpired).or(seen(page, errors.unauthorized)).first(),
  ).toBeVisible();
  await expect(button(page, admin.signedOut.button)).toBeVisible();
});

for (const [name, mock, text] of [
  ['a firewall block', firewallBlock, errors.rateLimited],
  ['a refusal by the API', mockResponses.listMembers.forbidden, admin.forbidden],
] as const) {
  test(`${name} on the member list is explained correctly`, async ({ page }) => {
    await answerWith(page, 'listMembers', mock);
    await page.goto('/admin?as=lead');
    await button(page, admin.signedOut.button).click();
    const accepted = name === 'a refusal by the API' ? [text, errors.forbidden] : [text];
    const found = accepted.map((candidate) => seen(page, candidate)).reduce((a, b) => a.or(b));
    await expect(found.first()).toBeVisible();
  });
}

test('an empty community shows empty lists, not errors', async ({ page }) => {
  await openAdmin(page, 'organizer');
  await expect(seen(page, admin.members.empty)).toBeVisible();
  await expect(seen(page, admin.seats.emptyReserved)).toBeVisible();
  await expect(seen(page, admin.seats.emptyWaiting)).toBeVisible();
});
