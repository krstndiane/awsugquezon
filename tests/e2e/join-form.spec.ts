/** The join form: mistakes, failures and privacy. */
import type { JoinRequest } from '@cloud-quezon/contract';
import { mockCommonErrors, mockResponses, type MockResponse } from '@cloud-quezon/contract/mocks';
import type { FieldName } from '@cloud-quezon/content';
import { expect, test, type Page } from '@playwright/test';
import {
  allMembers,
  joinAndConfirm,
  joinAndGetToken,
  memberByEmail,
  reset,
} from '../support/api.ts';
import {
  answerWith,
  checkbox,
  choose,
  controlOf,
  errors,
  fillJoinForm,
  firewallBlock,
  form,
  headingNamed,
  joinInBrowser,
  pages,
  recordChanges,
  seen,
  submitButton,
  textField,
} from '../support/pages.ts';
import { joinRequest } from '../support/people.ts';

test.beforeEach(() => reset());

/** An error belongs to its field when assistive technology announces it with that field. */
async function expectFieldError(page: Page, field: FieldName, message: string) {
  await expect(seen(page, message)).toBeVisible();
  const control = await controlOf(page, field);
  const announced = await control.evaluate((element) => {
    // For radio buttons the message may be on the group instead of on each button.
    const holders = [element, element.closest('fieldset, [role="radiogroup"], [role="group"]')];
    return holders.map((holder) => {
      const ids = ['aria-describedby', 'aria-errormessage']
        .flatMap((name) => (holder?.getAttribute(name) ?? '').split(/\s+/))
        .filter(Boolean);
      const texts = ids.map((id) => document.getElementById(id)?.textContent ?? '');
      return { text: texts.join(' '), invalid: holder?.getAttribute('aria-invalid') === 'true' };
    });
  });
  expect(announced.map(({ text }) => text).join(' ')).toContain(message);
  expect(
    announced.some(({ invalid }) => invalid),
    `${field} is not marked invalid`,
  ).toBe(true);
}

const expectValuesKept = async (page: Page, person: JoinRequest) => {
  await expect(textField(page, 'fullName')).toHaveValue(person.fullName);
  await expect(textField(page, 'email')).toHaveValue(person.email);
  await expect(textField(page, 'organization')).toHaveValue(person.organization);
  await expect(checkbox(page, 'privacyConsent')).toBeChecked();
};

test('everything a person enters is saved', async ({ page }) => {
  const person = joinRequest({
    fullName: 'Niña Peñaflor',
    occupation: 'educator',
    municipality: 'general_nakar',
    awsExperience: 'certified',
    topicInterest: 'Security',
    isUnder18: true,
    emailUpdates: true,
  });
  await joinInBrowser(page, person);
  const { privacyConsent, ...details } = person;
  expect(privacyConsent).toBe(true);
  expect(await memberByEmail(person.email)).toMatchObject(details);
});

test('email updates and consent are not ticked in advance, and nothing is chosen', async ({
  page,
}) => {
  await page.goto('/join');
  await expect(checkbox(page, 'privacyConsent')).not.toBeChecked();
  await expect(checkbox(page, 'emailUpdates')).not.toBeChecked();
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(
    page.getByRole('link', { name: form.fields.privacyConsent.linkLabel }).first(),
  ).toHaveAttribute('href', /\/privacy\/?$/);
});

test('an empty form shows an error at every required field and sends nothing', async ({ page }) => {
  const changes = recordChanges(page);
  await page.goto('/join');
  await submitButton(page).click();
  for (const [field, { errors: texts }] of Object.entries(form.fields).flatMap(([name, value]) =>
    'errors' in value && 'required' in value.errors ? [[name, value] as const] : [],
  )) {
    await expectFieldError(page, field as FieldName, (texts as { required: string }).required);
  }
  expect(changes).toEqual([]);
});

test('correcting a mistake keeps the other answers', async ({ page }) => {
  const person = joinRequest();
  await page.goto('/join');
  await fillJoinForm(page, { ...person, email: 'not-an-address' });
  await submitButton(page).click();
  await expectFieldError(page, 'email', form.fields.email.errors.invalid);
  await expectValuesKept(page, { ...person, email: 'not-an-address' });
  await textField(page, 'email').fill(person.email);
  await submitButton(page).click();
  await expect(headingNamed(page, pages.join.success.heading)).toBeVisible();
});

test('errors from the server appear at the right fields', async ({ page }) => {
  const person = joinRequest();
  await answerWith(page, 'joinMember', mockResponses.joinMember.validationError);
  await page.goto('/join');
  await fillJoinForm(page, person);
  await submitButton(page).click();
  await expectFieldError(page, 'fullName', form.fields.fullName.errors.tooShort);
  await expectFieldError(page, 'email', form.fields.email.errors.invalid);
  await expectFieldError(page, 'municipality', form.fields.municipality.errors.required);
  await expectValuesKept(page, person);
});

const failures: [string, MockResponse, string[]][] = [
  ['API Gateway throttling (429)', mockCommonErrors.rateLimited, [errors.rateLimited]],
  ['a firewall block (403 with HTML)', firewallBlock, [errors.rateLimited]],
  [
    'a refusal by the API (403 in the contract shape)',
    mockCommonErrors.forbidden,
    [errors.forbidden],
  ],
  // The copy has a general text and one for this form. Either is clear.
  ['a server error (500)', mockCommonErrors.serverError, [errors.server, pages.join.error]],
  ['an unavailable server (503)', mockCommonErrors.unavailable, [errors.server, pages.join.error]],
];
for (const [name, mock, texts] of failures) {
  test(`after ${name} the form explains it, keeps the answers and can be sent again`, async ({
    page,
  }) => {
    const person = joinRequest();
    await answerWith(page, 'joinMember', mock);
    await page.goto('/join');
    await fillJoinForm(page, person);
    await submitButton(page).click();
    await expect(
      texts
        .map((text) => seen(page, text))
        .reduce((a, b) => a.or(b))
        .first(),
    ).toBeVisible();
    await expectValuesKept(page, person);
    await page.unrouteAll();
    await submitButton(page).click();
    await expect(headingNamed(page, pages.join.success.heading)).toBeVisible();
  });
}

test('without a connection the form explains it and keeps the answers', async ({ page }) => {
  const person = joinRequest();
  await page.route('**/api/members', (route) => route.abort());
  await page.goto('/join');
  await fillJoinForm(page, person);
  await submitButton(page).click();
  await expect(seen(page, errors.network).or(seen(page, pages.join.error)).first()).toBeVisible();
  await expectValuesKept(page, person);
});

test('double tapping Join sends the form once', async ({ page }) => {
  const changes = recordChanges(page);
  await page.route('**/api/members', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.continue();
  });
  await page.goto('/join');
  await fillJoinForm(page, joinRequest());
  await submitButton(page).dblclick();
  await expect(headingNamed(page, pages.join.success.heading)).toBeVisible();
  expect(changes).toEqual(['POST /api/members']);
  expect(await allMembers()).toHaveLength(1);
});

test('new, unconfirmed and confirmed addresses show the same screen', async ({ page }) => {
  const pending = await joinAndGetToken();
  const confirmed = await joinAndConfirm();
  const screens: string[] = [];
  for (const email of [joinRequest().email, pending.person.email, confirmed.person.email]) {
    await joinInBrowser(page, joinRequest({ email }));
    screens.push(await page.locator('main').innerText());
  }
  expect(new Set(screens).size).toBe(1);
  for (const { person } of [pending, confirmed]) expect(screens[0]).not.toContain(person.email);
});

test('the spam trap is hidden from people but present for robots', async ({ page }) => {
  await page.goto('/join');
  const trap = page.locator('input[name="website"]');
  await expect(trap).toHaveCount(1);
  await expect(page.getByRole('textbox', { name: form.spamTrap.label })).toHaveCount(0);
  await expect(trap).toHaveAttribute('tabindex', '-1');
  const box = await trap.boundingBox();
  const viewport = page.viewportSize()!;
  const inSight =
    box !== null &&
    box.width > 1 &&
    box.height > 1 &&
    box.x + box.width > 0 &&
    box.y + box.height > 0 &&
    box.x < viewport.width;
  const transparent = await trap.evaluate((element) => {
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.opacity === '0' || style.visibility === 'hidden') return true;
      if (style.clipPath !== 'none' || style.clip !== 'auto') return true;
      if (style.overflow === 'hidden' && node.getBoundingClientRect().height <= 1) return true;
    }
    return false;
  });
  expect(inSight && !transparent, 'people can see the spam trap').toBe(false);
});

test('when the kickoff is full, the form says so', async ({ page }) => {
  await reset({ limit: 0 });
  await page.goto('/join');
  await expect(seen(page, pages.join.kickoffFull)).toBeVisible();
});

test('when the kickoff is closed, the form says so and still accepts members', async ({ page }) => {
  await reset({ status: 'CLOSED' });
  await page.goto('/join');
  await expect(seen(page, pages.join.kickoffClosed)).toBeVisible();
  const { fields } = form;
  const person = joinRequest({ attendKickoff: false });
  // The page has already answered the kickoff question with No, so this fills in the rest.
  await textField(page, 'fullName').fill(person.fullName);
  await textField(page, 'email').fill(person.email);
  await textField(page, 'organization').fill(person.organization);
  await choose(page, 'occupation', fields.occupation.options[person.occupation]);
  await choose(page, 'municipality', fields.municipality.options[person.municipality]);
  await choose(page, 'awsExperience', fields.awsExperience.options[person.awsExperience]);
  await choose(page, 'isUnder18', form.no);
  await checkbox(page, 'privacyConsent').check();
  await submitButton(page).click();
  await expect(headingNamed(page, pages.join.success.heading)).toBeVisible();
  expect((await memberByEmail(person.email)).attendKickoff).toBe(false);
});
