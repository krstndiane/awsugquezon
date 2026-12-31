import { errors, form, labels, type FieldName } from '@cloud-quezon/content';
import { emails } from '@cloud-quezon/content/emails';
import { pages } from '@cloud-quezon/content/pages';
import type { JoinRequest, RouteName } from '@cloud-quezon/contract';
import { routes } from '@cloud-quezon/contract';
import type { MockResponse } from '@cloud-quezon/contract/mocks';
import { expect, type Locator, type Page } from '@playwright/test';
import { eventId, signIn } from './api.ts';
import type { Role } from '@cloud-quezon/contract';

export { emails, errors, form, labels, pages };

/** Every release 1 page, with the text it must show. */
export const sitePages = [
  { path: '/', title: pages.home.meta.title, heading: pages.home.heading },
  { path: '/about', title: pages.about.meta.title, heading: pages.about.heading },
  { path: '/events', title: pages.events.meta.title, heading: pages.events.heading },
  { path: `/events/${eventId}`, title: pages.event.meta.title, heading: pages.event.heading },
  { path: '/join', title: pages.join.meta.title, heading: pages.join.heading },
  { path: '/confirm', title: pages.confirm.meta.title, heading: null },
  { path: '/seat', title: pages.seat.meta.title, heading: null },
  { path: '/contact', title: pages.contact.meta.title, heading: pages.contact.heading },
  { path: '/privacy', title: pages.privacy.meta.title, heading: pages.privacy.heading },
  { path: '/admin', title: pages.admin.meta.title, heading: pages.admin.heading },
] as const;

export const publicPaths = sitePages.map(({ path }) => path).filter((path) => path !== '/admin');

/** Finds text on the page wherever the design puts it. */
export const seen = (page: Page, text: string | RegExp) =>
  page.getByText(text).filter({ visible: true }).first();

export const headingNamed = (page: Page, name: string) =>
  page.getByRole('heading', { name, exact: true }).filter({ visible: true }).first();

export const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).filter({ visible: true });

/**
 * Opens an emailed link as a new visit. Going from /seat to /seat#token=... would only change the
 * part after "#" and not load the page again.
 */
export async function openLink(page: Page, link: string): Promise<void> {
  await page.goto('about:blank');
  await page.goto(link);
}

// --- The join form ---

const textFields = ['fullName', 'email', 'organization', 'topicInterest'] as const;
type TextField = (typeof textFields)[number];
type ChoiceField = Exclude<FieldName, TextField | 'privacyConsent' | 'emailUpdates'>;

export const textField = (page: Page, field: TextField) =>
  page.getByRole('textbox', { name: form.fields[field].label });

export const checkbox = (page: Page, field: 'privacyConsent' | 'emailUpdates') =>
  page.getByRole('checkbox', {
    name: field === 'privacyConsent' ? /privacy notice/i : form.fields.emailUpdates.label,
  });

const select = (page: Page, field: ChoiceField) =>
  page.getByRole('combobox', { name: form.fields[field].label });

const group = (page: Page, field: ChoiceField) => {
  const name = form.fields[field].label;
  return page.getByRole('radiogroup', { name }).or(page.getByRole('group', { name })).first();
};

/** The brief does not say whether a choice is a list or radio buttons, so both are accepted. */
export async function choose(page: Page, field: ChoiceField, label: string): Promise<void> {
  await expect(select(page, field).or(group(page, field)).first()).toBeVisible();
  if ((await select(page, field).count()) > 0) {
    await select(page, field).selectOption({ label });
  } else {
    await group(page, field).getByRole('radio', { name: label, exact: true }).check();
  }
}

/** The controls that hold a field, for checks on focus and errors. */
export async function controlOf(page: Page, field: FieldName): Promise<Locator> {
  if (field === 'privacyConsent' || field === 'emailUpdates') return checkbox(page, field);
  if ((textFields as readonly string[]).includes(field)) return textField(page, field as TextField);
  const list = select(page, field as ChoiceField);
  return (await list.count()) > 0
    ? list
    : group(page, field as ChoiceField)
        .getByRole('radio')
        .first();
}

const yesNo = (value: boolean) => (value ? form.yes : form.no);

export async function fillJoinForm(page: Page, person: JoinRequest): Promise<void> {
  const { fields } = form;
  await textField(page, 'fullName').fill(person.fullName);
  await textField(page, 'email').fill(person.email);
  await choose(page, 'occupation', fields.occupation.options[person.occupation]);
  await textField(page, 'organization').fill(person.organization);
  await choose(page, 'municipality', fields.municipality.options[person.municipality]);
  await choose(page, 'awsExperience', fields.awsExperience.options[person.awsExperience]);
  if (person.topicInterest) await textField(page, 'topicInterest').fill(person.topicInterest);
  await choose(page, 'isUnder18', yesNo(person.isUnder18));
  await choose(page, 'attendKickoff', yesNo(person.attendKickoff));
  await checkbox(page, 'privacyConsent').check();
  if (person.emailUpdates) await checkbox(page, 'emailUpdates').check();
}

export const submitButton = (page: Page) => button(page, form.submit);

export async function joinInBrowser(page: Page, person: JoinRequest): Promise<void> {
  await page.goto('/join');
  await fillJoinForm(page, person);
  await submitButton(page).click();
  await expect(headingNamed(page, pages.join.success.heading)).toBeVisible();
}

// --- Imitated answers, for states that are hard to reach for real ---

export async function answerWith(page: Page, name: RouteName, mock: MockResponse): Promise<void> {
  const { method, path } = routes[name];
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (route.request().method() !== method) return route.fallback();
      await route.fulfill({
        status: mock.status,
        ...(mock.contentType ? { contentType: mock.contentType } : {}),
        body: typeof mock.body === 'string' ? mock.body : JSON.stringify(mock.body),
      });
    },
  );
}

/** What the firewall sends when it blocks someone: not our error shape, not even JSON. */
export const firewallBlock = {
  status: 403,
  contentType: 'text/html' as never,
  body: '<!DOCTYPE html><html><body><h1>403 ERROR</h1><p>Request blocked.</p></body></html>',
} satisfies MockResponse;

/** Lists the changes the page asks the API to make. Looking (GET, or viewing a seat) is no change. */
export function recordChanges(page: Page): string[] {
  const changes: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (!pathname.startsWith('/api/') || request.method() === 'GET') return;
    if (pathname !== routes.viewSeat.path) changes.push(`${request.method()} ${pathname}`);
  });
  return changes;
}

// --- Organizers ---

/** A member in the list: closed, it shows the name and status; opened, everything else. */
export const memberEntry = (page: Page, fullName: string) => {
  // "Halimbawa 1" must not find "Halimbawa 10".
  const name = new RegExp(`${fullName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`);
  return page.locator('details').filter({ has: page.locator('summary', { hasText: name }) });
};

/** Opens a member's entry with a click, as a person would, and returns it. */
export async function openMember(page: Page, fullName: string): Promise<Locator> {
  const entry = memberEntry(page, fullName);
  await entry.locator('summary').click();
  await expect(entry).toHaveAttribute('open');
  return entry;
}

export async function openAdmin(page: Page, role: Role): Promise<void> {
  await page.goto(`/admin?as=${role}`);
  await button(page, pages.admin.signedOut.button).click();
  await expect(headingNamed(page, pages.admin.members.heading)).toBeVisible();
}

/** Signs in a person whose account exists but has no role. */
export async function openAdminWithoutRole(page: Page): Promise<void> {
  const accessToken = await signIn();
  await page.route('**/__local/token', (route) => route.fulfill({ json: { accessToken } }));
  await page.goto('/admin');
  await button(page, pages.admin.signedOut.button).click();
}
