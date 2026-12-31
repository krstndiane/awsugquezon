import { privacyNoticeVersion } from '@cloud-quezon/content';
import type { ListMembersResponse } from '@cloud-quezon/contract';
import { mockJoinRequest } from '@cloud-quezon/contract/mocks';
import { describe, expect, test } from 'vitest';
import { days, useApi } from './api.ts';

const api = useApi();
const email = mockJoinRequest.email;

describe('sign-up', () => {
  test('saves a pending member with the consent version and time, and emails a link', async () => {
    expect((await api.join()).status).toBe(202);
    const [member] = await api.items('MEMBER#');
    expect(member).toMatchObject({
      status: 'PENDING',
      fullName: 'Liwayway Peñaflor',
      privacyNoticeVersion,
      confirmedAt: null,
    });
    expect(member?.['privacyConsentAt']).toBe(member?.['createdAt']);
    const [message] = await api.emails();
    expect(message).toMatchObject({ to: email, template: 'confirmMembership' });
    expect(message?.text).toMatch(/https:\/\/example\.org\/confirm#token=[0-9a-f]{64}\n/);
  });

  test('gives the same answer for new, pending and confirmed emails', async () => {
    const first = await api.join();
    const pending = await api.join();
    await api.confirm(await api.token(email, 'confirmMembership'));
    const confirmed = await api.join();
    for (const response of [pending, confirmed]) {
      expect(response.status).toBe(first.status);
      expect(response.text).toBe(first.text);
    }
  });

  test('signing up again while pending replaces the details and the link, not the member', async () => {
    await api.join({ email: 'Tala@Example.com', organization: 'First School' });
    const oldToken = await api.token('Tala@Example.com', 'confirmMembership');
    await api.join({ email: ' tala@example.com ', organization: 'Second School' });

    const members = await api.items('MEMBER#');
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ organization: 'Second School' });
    expect(await api.items('EMAIL#')).toHaveLength(1);
    expect(await api.items('TOKEN#')).toHaveLength(1);

    const old = await api.confirm<{ error: { code: string } }>(oldToken);
    expect([old.status, old.body.error.code]).toEqual([400, 'TOKEN_INVALID']);
    const newest = await api.token('tala@example.com', 'confirmMembership');
    expect((await api.confirm(newest)).status).toBe(200);
  });

  test('signing up again while confirmed changes nothing and uses the stored name', async () => {
    await api.addMember('tala', { fullName: 'Tala Di-Totoo' });
    const before = await api.items();
    await api.join({ email: 'TALA@example.com', fullName: 'Somebody Else' });
    expect(await api.items()).toEqual(before);
    const last = (await api.emails()).at(-1);
    expect(last).toMatchObject({ to: 'tala@example.com', template: 'alreadyRegistered' });
    expect(last?.text).toContain('Hello Tala Di-Totoo,');
  });

  test('20 simultaneous sign-ups with one email create one member and one working link', async () => {
    const responses = await Promise.all(Array.from({ length: 20 }, () => api.join()));
    expect(responses.every(({ status }) => status === 202)).toBe(true);
    expect(await api.items('MEMBER#')).toHaveLength(1);
    expect(await api.items('EMAIL#')).toHaveLength(1);
    expect(await api.items('TOKEN#')).toHaveLength(1);
  });

  test('the spam trap gets the usual answer, and nothing is saved or sent', async () => {
    const normal = await api.join({ email: 'other@example.com' });
    await api.control('reset');
    const trapped = await api.join({ website: 'https://spam.example' });
    expect([trapped.status, trapped.text]).toEqual([202, normal.text]);
    expect(await api.items('MEMBER#')).toHaveLength(0);
    expect(await api.emails()).toHaveLength(0);
  });

  test('refuses invalid input with field codes and saves nothing', async () => {
    const response = await api.call('POST', '/api/members', { fullName: 'A', email: 'nobody' });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      fields: { fullName: 'tooShort', email: 'invalid', privacyConsent: 'required' },
    });
    for (const body of ['', '[]', '{"fullName":', 'null']) {
      expect((await api.call('POST', '/api/members', body)).status).toBe(400);
    }
    expect(await api.items('MEMBER#')).toHaveLength(0);
  });
});

describe('confirmation', () => {
  test('repeating it is safe and says so', async () => {
    const member = await api.addMember('tala');
    const again = await api.confirm(member.confirmToken);
    expect(again.body).toMatchObject({ alreadyConfirmed: true, seat: { status: 'RESERVED' } });
    expect((await api.event()).placesTaken).toBe(1);
    expect(await api.emails({ template: 'seatReserved' })).toHaveLength(1);
  });

  test('20 simultaneous presses give one seat, one count and one email', async () => {
    await api.join();
    const token = await api.token(email, 'confirmMembership');
    const responses = await Promise.all(Array.from({ length: 20 }, () => api.confirm(token)));
    expect(responses.every(({ status }) => status === 200)).toBe(true);
    expect(responses.filter(({ body }) => !body.alreadyConfirmed)).toHaveLength(1);
    expect((await api.event()).placesTaken).toBe(1);
    expect(await api.registrations('RESERVED')).toHaveLength(1);
    expect(await api.emails({ template: 'seatReserved' })).toHaveLength(1);
  });

  test('gives no seat when none was asked for', async () => {
    await api.join({ attendKickoff: false });
    const response = await api.confirm(await api.token(email, 'confirmMembership'));
    expect(response.body).toEqual({
      memberStatus: 'CONFIRMED',
      alreadyConfirmed: false,
      seat: null,
    });
    expect((await api.event()).placesTaken).toBe(0);
  });

  test('gives no seat when the event is closed or over', async () => {
    await api.control('reset', { status: 'CLOSED' });
    expect((await api.addMember('closed')).status).toBeUndefined();
    await api.control('reset');
    await api.control('clock', { now: '2027-01-22T15:59:00.000Z' });
    expect((await api.addMember('last-minute')).status).toBe('RESERVED');
    await api.control('clock', { now: '2027-01-22T16:00:00.000Z' });
    expect((await api.addMember('too-late')).status).toBeUndefined();
  });

  test('the link works just before 7 days and not after, although the item still exists', async () => {
    const start = Date.now();
    await api.join();
    const token = await api.token(email, 'confirmMembership');
    await api.control('clock', { now: days(7, start + 60_000) });
    expect(await api.items('TOKEN#')).toHaveLength(1);
    const late = await api.confirm<{ error: { code: string } }>(token);
    expect([late.status, late.body.error.code]).toEqual([410, 'TOKEN_EXPIRED']);
    await api.control('clock', { now: days(7, start - 60_000) });
    expect((await api.confirm(token)).status).toBe(200);
  });

  test('refuses unknown, damaged and wrong-purpose tokens', async () => {
    const member = await api.addMember('tala');
    const attempts = [
      api.confirm<unknown>('0'.repeat(64)),
      api.confirm<unknown>('short'),
      api.confirm<unknown>(member.seatToken),
      api.view<unknown>(member.confirmToken),
      api.cancel<unknown>(member.confirmToken),
      api.call<unknown>('POST', '/api/members/confirm', {}),
    ];
    for (const response of await Promise.all(attempts)) {
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ error: { code: 'TOKEN_INVALID', fields: {} } });
    }
    const notJson = await api.call('POST', '/api/members/confirm', 'token');
    expect(notJson.body.error.code).toBe('VALIDATION_FAILED');
    expect((await api.event()).placesTaken).toBe(1);
  });

  test('tokens are stored only as hashes', async () => {
    const member = await api.addMember('tala');
    const stored = JSON.stringify(await api.items(), (_key, value: unknown) =>
      value instanceof Set ? [...value] : value,
    );
    expect(stored).not.toContain(member.confirmToken);
    expect(stored).not.toContain(member.seatToken);
  });

  test('opening a link changes nothing', async () => {
    await api.join();
    const before = await api.items();
    const token = await api.token(email, 'confirmMembership');
    for (const path of ['/api/members/confirm', '/api/registrations/view']) {
      expect((await api.call('GET', `${path}?token=${token}`)).status).toBe(404);
    }
    expect(await api.items()).toEqual(before);
  });
});

describe('cleanup', () => {
  test('deletes unconfirmed members and email locks after 7 days, and nobody else', async () => {
    const start = Date.now();
    await api.join({ email: 'old@example.com' });
    const oldToken = await api.token('old@example.com', 'confirmMembership');
    await api.addMember('confirmed');
    await api.join({ email: 'renewed@example.com' });
    await api.control('clock', { now: days(3, start) });
    await api.join({ email: 'renewed@example.com' });
    await api.join({ email: 'recent@example.com' });

    await api.control('clock', { now: days(6.9, start) });
    await api.control('cleanup');
    expect(await api.items('MEMBER#')).toHaveLength(4);

    await api.control('clock', { now: days(7.1, start) });
    await api.control('cleanup');
    await api.control('cleanup');
    const left = (await api.items('MEMBER#')).map((member) => member['email']).sort();
    expect(left).toEqual(['confirmed@example.com', 'recent@example.com', 'renewed@example.com']);
    expect(await api.items('EMAIL#')).toHaveLength(3);
    expect(await api.items('AUDIT#')).toHaveLength(1);
    expect((await api.confirm<unknown>(oldToken)).status).toBe(410);

    // The address can be used again.
    await api.join({ email: 'old@example.com' });
    expect(await api.items('MEMBER#')).toHaveLength(4);
  });
});

test('only confirmed members count toward the target', async () => {
  await api.addMember('one');
  await api.addMember('two', { attendKickoff: false });
  await api.join({ email: 'pending@example.com' });
  const { body } = await api.call<ListMembersResponse>(
    'GET',
    '/api/admin/members?status=PENDING',
    undefined,
    await api.signIn('organizer'),
  );
  expect(body.members).toHaveLength(1);
  expect(body.confirmedTotal).toBe(2);
});
