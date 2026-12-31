/** The organizer journey through the API. */
import { memberCsvColumns, normalizeEmail } from '@cloud-quezon/contract';
import { beforeEach, describe, expect, test } from 'vitest';
import {
  allMembers,
  call,
  errorOf,
  eventId,
  join,
  joinAndConfirm,
  joinAndGetToken,
  listMembers,
  memberByEmail,
  ok,
  reset,
  seatList,
  setClock,
  signIn,
  viewSeat,
} from '../support/api.ts';
import { tokenFrom, waitForMail } from '../support/mail.ts';
import { sha256, storedItems, withKey } from '../support/table.ts';

beforeEach(() => reset());

const auditItems = async () => withKey(await storedItems(), 'AUDIT#');
const emailsOf = (people: { email: string }[]) => people.map(({ email }) => email);

describe('member list', () => {
  test('pages hold every member exactly once, newest first', async () => {
    const joined: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      await setClock(`2027-01-09T0${index}:00:00.000Z`);
      joined.unshift((await join()).email);
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await listMembers({ limit: 2, ...(cursor ? { cursor } : {}) });
      expect(page.members.length).toBeLessThanOrEqual(2);
      seen.push(...emailsOf(page.members));
      cursor = page.nextCursor;
      for (const email of cursor ? joined : []) {
        expect(Buffer.from(cursor!, 'base64').toString()).not.toContain(email);
      }
    } while (cursor && seen.length <= 5);
    expect(seen).toEqual(joined);
  });

  test('newest first also holds when pending and confirmed members are mixed', async () => {
    const joined: string[] = [];
    for (let index = 0; index < 6; index += 1) {
      await setClock(`2027-01-09T0${index}:00:00.000Z`);
      const { person } = await (index % 2 ? joinAndConfirm() : joinAndGetToken());
      joined.unshift(person.email);
    }
    expect(emailsOf(await allMembers({ limit: 4 }))).toEqual(joined);
  });

  test('filters by status and by sign-up day in Philippine time', async () => {
    await setClock('2027-01-09T15:59:00.000Z'); // January 9, 23:59
    const ninth = await joinAndConfirm();
    await setClock('2027-01-09T16:01:00.000Z'); // January 10, 00:01
    const tenth = await joinAndGetToken();

    expect(emailsOf(await allMembers({ status: 'CONFIRMED' }))).toEqual([ninth.person.email]);
    expect(emailsOf(await allMembers({ status: 'PENDING' }))).toEqual([tenth.person.email]);
    expect(emailsOf(await allMembers({ to: '2027-01-09' }))).toEqual([ninth.person.email]);
    expect(emailsOf(await allMembers({ from: '2027-01-10' }))).toEqual([tenth.person.email]);
    expect(emailsOf(await allMembers({ from: '2027-01-09', to: '2027-01-10' }))).toHaveLength(2);
    expect(await allMembers({ from: '2027-01-11' })).toEqual([]);
  });

  test.each([
    ['status', 'UNKNOWN'],
    ['from', '10/01/2027'],
    ['limit', '101'],
    ['limit', '0'],
  ])('refuses %s=%s', async (name, value) => {
    const reply = await call('listMembers', {
      query: { [name]: value },
      accessToken: await signIn('lead'),
    });
    expect(reply.status).toBe(400);
    expect(errorOf(reply).fields).toEqual({ [name]: 'invalid' });
  });
});

describe('seat list', () => {
  test('shows who has a seat and who waits, and leaves out cancelled places', async () => {
    await reset({ limit: 2 });
    const people = [];
    for (let index = 0; index < 4; index += 1) {
      await setClock(`2027-01-09T0${index}:00:00.000Z`);
      people.push(await joinAndConfirm());
    }
    await ok('cancelSeat', { body: { token: people[3]!.seatToken } });
    const list = await seatList();
    expect(list.event).toMatchObject({ limit: 2, placesTaken: 2, placesLeft: 0 });
    expect(emailsOf(list.reserved)).toEqual(people.slice(0, 2).map(({ person }) => person.email));
    expect(emailsOf(list.waiting)).toEqual([people[2]!.person.email]);
  });

  test('an unknown event is not found', async () => {
    const reply = await call('listEventRegistrations', {
      params: { id: 'no-such-event' },
      accessToken: await signIn('lead'),
    });
    expect(reply.status).toBe(404);
    expect(errorOf(reply).code).toBe('NOT_FOUND');
  });
});

/** A small CSV reader, so the test does not trust the writer's own idea of quoting. */
function readCsv(text: string): string[][] {
  const rows: string[][] = [[]];
  for (const match of text.matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|$)/g)) {
    if (match.index === text.length) break;
    rows.at(-1)!.push(match[1]?.replaceAll('""', '"') ?? match[2] ?? '');
    if (match[3] === '\r\n') rows.push([]);
  }
  return rows.filter((row) => row.length > 0);
}

describe('CSV export', () => {
  test('is a UTF-8 file with every field, and dangerous cells are neutralized', async () => {
    const names = ['=1+1', '+63 900', '-2+3', '@SUM(A1)', 'Niña "Baby", Halimbawa'];
    for (const [index, fullName] of names.entries()) {
      await setClock(`2027-01-09T0${index}:00:00.000Z`);
      await join({ fullName, organization: `=${index}`, topicInterest: '@topic' });
    }
    const reply = await call('exportMembers', { accessToken: await signIn('technical') });

    expect(reply.status).toBe(200);
    expect(reply.headers.get('content-type')).toMatch(/^text\/csv/);
    expect(reply.text.startsWith('\uFEFF')).toBe(true);
    expect(reply.text.replaceAll('\r\n', '')).not.toContain('\n');
    const [header, ...rows] = readCsv(reply.text.slice(1));
    expect(header).toEqual(memberCsvColumns);
    const column = (name: (typeof memberCsvColumns)[number]) =>
      rows.map((row) => row[memberCsvColumns.indexOf(name)]);
    expect(column('fullName').sort()).toEqual(
      ["'=1+1", "'+63 900", "'-2+3", "'@SUM(A1)", 'Niña "Baby", Halimbawa'].sort(),
    );
    for (const cell of rows.flat()) expect(cell).not.toMatch(/^[=+\-@]/);
    expect(new Set(column('topicInterest'))).toEqual(new Set(["'@topic"]));
  });

  test('uses the same filters as the list', async () => {
    const confirmed = await joinAndConfirm();
    const pending = await joinAndGetToken();
    const text = (await ok('exportMembers', {
      query: { status: 'CONFIRMED' },
      accessToken: await signIn('lead'),
    })) as string;
    expect(text).toContain(confirmed.person.email);
    expect(text).not.toContain(pending.person.email);
  });

  test('holds more members than one page of the list', async () => {
    const people = await Promise.all(Array.from({ length: 110 }, () => join()));
    const text = (await ok('exportMembers', { accessToken: await signIn('lead') })) as string;
    const rows = readCsv(text.slice(1)).slice(1);
    const emails = rows.map((row) => row[memberCsvColumns.indexOf('email')]);
    expect(emails.sort()).toEqual(emailsOf(people).sort());
  });

  test('each export is written to the audit log, without personal data', async () => {
    const person = await join({ fullName: 'Amihan Lihim' });
    const accessToken = await signIn('lead');
    expect(await auditItems()).toEqual([]);
    await ok('exportMembers', { accessToken });
    await ok('exportMembers', { accessToken });
    const items = await auditItems();
    expect(items).toHaveLength(2);
    expect(String(items[0]!.PK!.S)).toMatch(/^AUDIT#\d{4}-\d{2}$/);
    expect(JSON.stringify(items)).not.toContain(person.email);
    expect(JSON.stringify(items)).not.toContain('Amihan');
  });
});

describe('deleting a member', () => {
  test('removes the member, email lock, tokens and seat, and promotes the next person', async () => {
    await reset({ limit: 1 });
    const { person, confirmToken, seatToken } = await joinAndConfirm({ fullName: 'Amihan Lihim' });
    const next = await joinAndConfirm();
    const { memberId } = await memberByEmail(person.email);

    await ok('deleteMember', { params: { id: memberId }, accessToken: await signIn('lead') });

    expect(emailsOf(await allMembers())).toEqual([next.person.email]);
    const list = await seatList();
    expect(emailsOf(list.reserved)).toEqual([next.person.email]);
    expect(list.waiting).toEqual([]);
    expect(list.event.placesTaken).toBe(1);
    const promotion = await waitForMail(next.person.email, 'seatAvailable');
    expect((await viewSeat(tokenFrom(promotion))).status).toBe('RESERVED');

    const items = await storedItems();
    expect(withKey(items, `MEMBER#${memberId}`)).toEqual([]);
    expect(withKey(items, `EVENT#${eventId}`, `REG#${memberId}`)).toEqual([]);
    expect(withKey(items, `EMAIL#${sha256(normalizeEmail(person.email))}`)).toEqual([]);
    for (const token of [confirmToken, seatToken]) {
      expect(withKey(items, `TOKEN#${sha256(token)}`)).toEqual([]);
    }
    expect(JSON.stringify(items)).not.toContain(person.email);
    expect(JSON.stringify(items)).not.toContain('Amihan');
    for (const [route, token] of [
      ['confirmMember', confirmToken],
      ['viewSeat', seatToken],
      ['cancelSeat', seatToken],
    ] as const) {
      expect(errorOf(await call(route, { body: { token } })).code).toBe('TOKEN_INVALID');
    }
  });

  test('is written to the audit log with the member id only', async () => {
    const person = await join({ fullName: 'Amihan Lihim' });
    const { memberId } = await memberByEmail(person.email);
    await ok('deleteMember', { params: { id: memberId }, accessToken: await signIn('technical') });
    const items = await auditItems();
    expect(items).toHaveLength(1);
    expect(JSON.stringify(items)).toContain(memberId);
    expect(JSON.stringify(items)).not.toContain(person.email);
    expect(JSON.stringify(items)).not.toContain('Amihan');
  });

  test('lets the person sign up again as a new member', async () => {
    const { person } = await joinAndConfirm();
    const { memberId } = await memberByEmail(person.email);
    await ok('deleteMember', { params: { id: memberId }, accessToken: await signIn('lead') });
    await ok('joinMember', { body: person });
    const again = await memberByEmail(person.email);
    expect(again.status).toBe('PENDING');
    expect(again.memberId).not.toBe(memberId);
  });

  test('refuses an id that is not a member id', async () => {
    const reply = await call('deleteMember', {
      params: { id: 'not-an-id' },
      accessToken: await signIn('lead'),
    });
    expect(reply.status).toBe(400);
    expect(errorOf(reply).code).toBe('VALIDATION_FAILED');
  });
});
