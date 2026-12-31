import type { ListMembersResponse } from '@cloud-quezon/contract';
import { memberCsvColumns } from '@cloud-quezon/contract';
import { describe, expect, test } from 'vitest';
import { useApi } from './api.ts';

const api = useApi();
const unknownId = '3f0c8a52-6b1e-4d7a-9c35-1a2b3c4d5e01';
const list = '/api/admin/members';

const memberId = async (email: string) =>
  String((await api.items('MEMBER#')).find((member) => member['email'] === email)?.['memberId']);

const listMembers = async (query = '') =>
  (
    await api.call<ListMembersResponse>(
      'GET',
      `${list}${query}`,
      undefined,
      await api.signIn('organizer'),
    )
  ).body;

describe('access', () => {
  const requests = [
    ['GET', list, 200, 200],
    ['GET', `${list}/export`, 200, 403],
    ['GET', '/api/admin/events/kickoff-2027/registrations', 200, 200],
    ['DELETE', `${list}/${unknownId}`, 204, 403],
  ] as const;

  test.each(requests)('%s %s', async (method, url, leadStatus, organizerStatus) => {
    const status = async (headers: Record<string, string>) =>
      (await api.call(method, url, undefined, headers)).status;
    expect(await status({})).toBe(401);
    expect(await status({ authorization: 'Bearer a.b.c' })).toBe(401);
    expect(await status(await api.signIn())).toBe(403);
    expect(await status(await api.signIn('not-lead', 'leads', 'Lead'))).toBe(403);
    expect(await status(await api.signIn('organizer'))).toBe(organizerStatus);
    expect(await status(await api.signIn('technical'))).toBe(leadStatus);
    expect(await status(await api.signIn('organizer', 'lead'))).toBe(leadStatus);
  });

  test('a refused deletion or export changes nothing', async () => {
    await api.addMember('tala');
    const before = await api.items();
    const organizer = await api.signIn('organizer');
    const id = await memberId('tala@example.com');
    const refused = await api.call('DELETE', `${list}/${id}`, undefined, organizer);
    expect(refused.body.error.code).toBe('FORBIDDEN');
    await api.call('GET', `${list}/export`, undefined, organizer);
    expect(await api.items()).toEqual(before);
  });

  test('every route refuses a request that did not come through CloudFront', async () => {
    const lead = await api.signIn('lead');
    const direct = { ...lead, 'x-local-direct': '1' };
    const all = [
      ['POST', '/api/members'],
      ['POST', '/api/members/confirm'],
      ['GET', '/api/events'],
      ['POST', '/api/registrations/view'],
      ['POST', '/api/registrations/cancel'],
      ...requests,
    ] as const;
    for (const [method, url] of all) {
      for (const headers of [direct, { ...direct, 'x-origin-verify': 'wrong' }]) {
        const response = await api.call(method, url, undefined, headers);
        expect([url, response.status]).toEqual([url, 403]);
        expect(response.body.error.code).toBe('FORBIDDEN');
      }
    }
  });
});

describe('member list', () => {
  test('pages through every member once, newest first, across both statuses', async () => {
    const emails: string[] = [];
    for (let i = 0; i < 7; i++) {
      const name = `person${i}`;
      if (i % 2) await api.addMember(name);
      else await api.join({ email: `${name}@example.com` });
      emails.unshift(`${name}@example.com`);
    }
    for (const limit of [1, 2, 3, 7]) {
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page: ListMembersResponse = await listMembers(
          `?limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`,
        );
        expect(page.members.length).toBeLessThanOrEqual(limit);
        seen.push(...page.members.map(({ email }) => email));
        cursor = page.nextCursor;
      } while (cursor);
      expect(seen).toEqual(emails);
    }
    expect((await listMembers('?status=CONFIRMED')).members).toHaveLength(3);
  });

  test('filters by Philippine days, both included', async () => {
    // 15:59 and 16:00 UTC are 23:59 and 00:00 in the Philippines.
    for (const [name, now] of [
      ['jan-1', '2027-01-01T15:59:00.000Z'],
      ['jan-2-start', '2027-01-01T16:00:00.000Z'],
      ['jan-2-end', '2027-01-02T15:59:00.000Z'],
      ['jan-3', '2027-01-02T16:00:00.000Z'],
    ] as const) {
      await api.control('clock', { now });
      await api.join({ email: `${name}@example.com` });
    }
    const names = async (query: string) =>
      (await listMembers(query)).members.map(({ email }) => email.split('@')[0]);
    expect(await names('?from=2027-01-02&to=2027-01-02')).toEqual(['jan-2-end', 'jan-2-start']);
    expect(await names('?from=2027-01-03')).toEqual(['jan-3']);
    expect(await names('?to=2027-01-01')).toEqual(['jan-1']);
    expect(await names('?from=2027-01-03&to=2027-01-01')).toEqual([]);
  });

  test('refuses invalid filters and shows only contract fields', async () => {
    const lead = await api.signIn('lead');
    const damaged = Buffer.from('2027-01-01#x').toString('base64url');
    for (const [query, field] of [
      ['from=yesterday', 'from'],
      ['limit=101', 'limit'],
      ['status=ALL', 'status'],
      [`cursor=${damaged}`, 'cursor'],
    ] as const) {
      const response = await api.call('GET', `${list}?${query}`, undefined, lead);
      expect(response.status).toBe(400);
      expect(response.body.error.fields).toEqual({ [field]: 'invalid' });
    }
    await api.join();
    const [member] = (await listMembers()).members;
    expect(Object.keys(member ?? {}).sort()).toEqual([...memberCsvColumns].sort());
  });
});

test('the export is safe for spreadsheets and is recorded without personal data', async () => {
  await api.join({
    email: '+plus@example.com',
    fullName: '=HYPERLINK("http://x")',
    organization: '@Work, Inc.',
    topicInterest: '-1+1',
  });
  await api.addMember('nena', { fullName: 'Niña Peñaflor' });
  const response = await api.call(
    'GET',
    `${list}/export`,
    undefined,
    await api.signIn('technical'),
  );
  expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8');
  expect(response.headers.get('content-disposition')).toContain('attachment');
  expect(response.headers.get('cache-control')).toBe('no-store');
  const lines = response.text.split('\r\n');
  expect(lines[0]).toBe(`\uFEFF${memberCsvColumns.join(',')}`);
  expect(lines[1]).toContain('Niña Peñaflor');
  expect(lines[2]).toContain(`"'=HYPERLINK(""http://x"")",'+plus@example.com,`);
  expect(lines[2]).toContain(`"'@Work, Inc."`);
  expect(lines[2]).toContain(`,'-1+1,`);

  const [audit] = await api.items('AUDIT#');
  expect(audit).toMatchObject({ action: 'EXPORT_MEMBERS', details: { count: 2 } });
  expect(audit?.['who']).toMatch(/^[0-9a-f-]{36}$/);
  expect(JSON.stringify(audit)).not.toContain('@');
});

describe('deletion', () => {
  test('removes the member, lock, tokens and registration, and promotes the next person', async () => {
    await api.control('reset', { limit: 1 });
    const seated = await api.addMember('seated');
    const waiting = await api.addMember('waiting');
    const url = `${list}/${await memberId(seated.email)}`;
    const lead = await api.signIn('lead');

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => api.call('DELETE', url, undefined, lead)),
    );
    responses.push(await api.call('DELETE', url, undefined, lead));
    expect(responses.map(({ status }) => status)).toEqual(Array(6).fill(204));

    expect(await api.items('MEMBER#')).toHaveLength(1);
    expect(await api.items('EMAIL#')).toHaveLength(1);
    // The other member's confirmation, waiting-list and new seat links.
    expect(await api.items('TOKEN#')).toHaveLength(3);
    expect(await api.items('AUDIT#')).toHaveLength(1);
    expect(await api.event()).toMatchObject({ placesTaken: 1, waitingCount: 0 });
    expect((await api.view(waiting.seatToken)).body.seat.status).toBe('RESERVED');
    expect(await api.emails({ template: 'seatAvailable' })).toHaveLength(1);
    expect(await api.emails({ template: 'seatCancelled' })).toHaveLength(0);
    for (const token of [seated.seatToken, seated.confirmToken]) {
      expect((await api.view<unknown>(token)).status).toBe(400);
      expect((await api.confirm<unknown>(token)).status).toBe(400);
    }
    // The person can join again as a new member.
    expect((await api.addMember('seated')).status).toBe('WAITING');
  });

  test('works for pending, waiting, cancelled and seatless members', async () => {
    await api.control('reset', { limit: 1 });
    await api.join({ email: 'pending@example.com' });
    await api.addMember('no-seat', { attendKickoff: false });
    const cancelled = await api.addMember('cancelled');
    await api.cancel(cancelled.seatToken);
    await api.addMember('seated');
    await api.addMember('waiting');
    const lead = await api.signIn('lead');
    for (const name of ['pending', 'no-seat', 'cancelled', 'waiting', 'seated']) {
      const url = `${list}/${await memberId(`${name}@example.com`)}`;
      expect((await api.call('DELETE', url, undefined, lead)).status).toBe(204);
    }
    const left = (await api.items()).filter(({ PK }) => !String(PK).startsWith('AUDIT#'));
    expect(left.map(({ PK }) => PK)).toEqual(['EVENT#kickoff-2027']);
    expect(await api.event()).toMatchObject({ placesTaken: 0, waitingCount: 0 });
    expect(await api.items('AUDIT#')).toHaveLength(5);
  });

  test('after the event, nobody is promoted', async () => {
    await api.control('reset', { limit: 1 });
    const seated = await api.addMember('seated');
    await api.addMember('waiting');
    await api.control('clock', { now: '2027-01-23T00:00:00.000Z' });
    const url = `${list}/${await memberId(seated.email)}`;
    expect((await api.call('DELETE', url, undefined, await api.signIn('lead'))).status).toBe(204);
    expect(await api.event()).toMatchObject({ placesTaken: 0, waitingCount: 1 });
    expect(await api.emails({ template: 'seatAvailable' })).toHaveLength(0);
  });

  test('refuses an id that is not one', async () => {
    const lead = await api.signIn('lead');
    const response = await api.call('DELETE', `${list}/%E0%A4%A`, undefined, lead);
    expect(response.body.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      fields: { id: 'invalid' },
    });
  });
});

test('an unknown event is not found', async () => {
  const response = await api.call(
    'GET',
    '/api/admin/events/other/registrations',
    undefined,
    await api.signIn('lead'),
  );
  expect([response.status, response.body.error.code]).toEqual([404, 'NOT_FOUND']);
});
