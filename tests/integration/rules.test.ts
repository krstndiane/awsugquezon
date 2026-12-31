/** "Rules that must hold", section 5 of the brief. The number in each name is the rule. */
import { normalizeEmail } from '@cloud-quezon/contract';
import { beforeEach, describe, expect, test } from 'vitest';
import {
  allMembers,
  call,
  cancelSeat,
  confirm,
  errorOf,
  inBatches,
  join,
  joinAndConfirm,
  joinAndGetToken,
  kickoff,
  listMembers,
  memberByEmail,
  ok,
  request,
  reset,
  runCleanup,
  seatList,
  setClock,
  signIn,
  start,
  viewSeat,
} from '../support/api.ts';
import { mailTo, tokenFrom, waitForMail } from '../support/mail.ts';
import { joinRequest } from '../support/people.ts';
import { sha256, storedItems, withKey } from '../support/table.ts';

const minute = 60_000;
const day = 24 * 60 * minute;
const after = (milliseconds: number) => new Date(start.getTime() + milliseconds);

beforeEach(() => reset());

/** The counter, the lists and the public number must always tell the same story. */
async function expectConsistentSeats(expected: { reserved: number; waiting: number }) {
  const { event, reserved, waiting } = await seatList();
  expect({ reserved: reserved.length, waiting: waiting.length }).toEqual(expected);
  expect(event.placesTaken).toBe(reserved.length);
  expect(event.placesTaken).toBeLessThanOrEqual(event.limit);
  expect(event.placesLeft).toBe(event.limit - reserved.length);
  expect((await kickoff()).placesLeft).toBe(event.placesLeft);
  const ids = [...reserved, ...waiting].map((person) => person.memberId);
  expect(new Set(ids).size).toBe(ids.length);
}

describe('rule 1: only confirmed members count', () => {
  test('rule 1: an unconfirmed sign-up is listed but not counted toward the target', async () => {
    const first = await joinAndGetToken({ attendKickoff: false });
    await joinAndGetToken({ attendKickoff: false });
    expect((await listMembers()).confirmedTotal).toBe(0);

    await confirm(first.token);
    const page = await listMembers();
    expect(page.confirmedTotal).toBe(1);
    expect(page.members.map((member) => member.status).sort()).toEqual(['CONFIRMED', 'PENDING']);
    // The target count does not depend on what is being filtered.
    expect((await listMembers({ status: 'PENDING' })).confirmedTotal).toBe(1);
  });
});

describe('rule 2: the kickoff limit is a setting on the event', () => {
  test('rule 2: the kickoff takes 120 registrations', async () => {
    expect(await kickoff()).toMatchObject({ limit: 120, placesLeft: 120, status: 'OPEN' });
  });

  test.each([1, 3])('rule 2: an event with limit %i fills at that number', async (limit) => {
    await reset({ limit });
    const statuses: (string | undefined)[] = [];
    for (let index = 0; index <= limit; index += 1) statuses.push((await joinAndConfirm()).status);
    expect(statuses).toEqual([...Array<string>(limit).fill('RESERVED'), 'WAITING']);
    expect((await kickoff()).limit).toBe(limit);
  });
});

describe('rule 3: concurrent requests never exceed the limit', () => {
  test('rule 3: 200 simultaneous confirmations give 120 seats and 80 waiting', async () => {
    const people = Array.from({ length: 200 }, () => ({}));
    const tokens = (await inBatches(people, 20, joinAndGetToken)).map(({ token }) => token);

    const results = await Promise.all(tokens.map(confirm));

    const count = (status: string) => results.filter(({ seat }) => seat?.status === status).length;
    expect({ reserved: count('RESERVED'), waiting: count('WAITING') }).toEqual({
      reserved: 120,
      waiting: 80,
    });
    await expectConsistentSeats({ reserved: 120, waiting: 80 });
  }, 180_000);

  test('rule 3: cancelling and confirming at the same moment keeps the counter right', async () => {
    await reset({ limit: 5 });
    const seated = await inBatches(
      Array.from({ length: 5 }, () => ({})),
      1,
      joinAndConfirm,
    );
    const arriving = await inBatches(
      Array.from({ length: 10 }, () => ({})),
      5,
      joinAndGetToken,
    );

    await Promise.all([
      ...seated.slice(0, 3).map(({ seatToken }) => cancelSeat(seatToken)),
      ...arriving.map(({ token }) => confirm(token)),
    ]);

    // Three seats were freed and ten people wanted one: no seat may be lost or given twice.
    await expectConsistentSeats({ reserved: 5, waiting: 7 });
  });
});

describe('rule 4: waiting list and promotion', () => {
  test('rule 4: registration 121 goes to the waiting list', async () => {
    await inBatches(
      Array.from({ length: 120 }, () => ({})),
      10,
      joinAndConfirm,
    );
    await expectConsistentSeats({ reserved: 120, waiting: 0 });

    const next = await joinAndConfirm();

    expect(next.status).toBe('WAITING');
    expect((await viewSeat(next.seatToken)).status).toBe('WAITING');
    await expectConsistentSeats({ reserved: 120, waiting: 1 });
  }, 180_000);

  test('rule 4: a cancellation promotes the earliest waiting member and emails them', async () => {
    await reset({ limit: 1 });
    // The second person to sign up confirms first, so that person is first in line.
    const seated = await joinAndConfirm();
    const slow = await joinAndGetToken();
    const quick = await joinAndGetToken();
    await setClock(after(minute));
    await confirm(quick.token);
    await setClock(after(2 * minute));
    await confirm(slow.token);
    expect((await seatList()).waiting.map(({ email }) => email)).toEqual([
      quick.person.email,
      slow.person.email,
    ]);

    await cancelSeat(seated.seatToken);

    const { reserved, waiting } = await seatList();
    expect(reserved.map(({ email }) => email)).toEqual([quick.person.email]);
    expect(waiting.map(({ email }) => email)).toEqual([slow.person.email]);
    await expectConsistentSeats({ reserved: 1, waiting: 1 });
    const mail = await waitForMail(quick.person.email, 'seatAvailable');
    expect((await viewSeat(tokenFrom(mail))).status).toBe('RESERVED');
    await waitForMail(seated.person.email, 'seatCancelled');
    expect(await mailTo(slow.person.email, 'seatAvailable')).toEqual([]);
  });

  test('rule 4: leaving the waiting list promotes nobody and frees no seat', async () => {
    await reset({ limit: 1 });
    await joinAndConfirm();
    const leaving = await joinAndConfirm();
    const staying = await joinAndConfirm();

    expect((await cancelSeat(leaving.seatToken)).status).toBe('CANCELLED');

    expect((await viewSeat(staying.seatToken)).status).toBe('WAITING');
    await expectConsistentSeats({ reserved: 1, waiting: 1 });
  });
});

describe('rule 5: tokens', () => {
  test('rule 5: tokens have at least 128 bits and never repeat', async () => {
    const tokens = (
      await inBatches(
        Array.from({ length: 20 }, () => ({})),
        5,
        joinAndConfirm,
      )
    ).flatMap(({ confirmToken, seatToken }) => [confirmToken, seatToken]);
    expect(new Set(tokens).size).toBe(40);
    for (const token of tokens) expect(token).toMatch(/^[0-9a-f]{32,128}$/);
    // No part may be a counter, a time or another fixed value: every position varies.
    const length = Math.min(...tokens.map((token) => token.length));
    for (let position = 0; position < length; position += 1) {
      expect(new Set(tokens.map((token) => token[position])).size).toBeGreaterThan(1);
    }
  });

  test('rule 5: only the hash of a token is stored', async () => {
    const { confirmToken, seatToken } = await joinAndConfirm();
    const items = await storedItems();
    const everything = JSON.stringify(items);
    for (const token of [confirmToken, seatToken]) expect(everything).not.toContain(token);
    expect(withKey(items, `TOKEN#${sha256(seatToken)}`, 'META')).toHaveLength(1);
  });

  test('rule 5: a token works only for its own purpose', async () => {
    const pending = await joinAndGetToken();
    const seated = await joinAndConfirm();
    const wrongUses = [
      call('viewSeat', { body: { token: pending.token } }),
      call('cancelSeat', { body: { token: pending.token } }),
      call('confirmMember', { body: { token: seated.seatToken } }),
    ];
    for (const reply of await Promise.all(wrongUses)) {
      expect(reply.status).toBe(400);
      expect(errorOf(reply).code).toBe('TOKEN_INVALID');
    }
    expect((await memberByEmail(pending.person.email)).status).toBe('PENDING');
    expect((await viewSeat(seated.seatToken)).status).toBe('RESERVED');
  });

  test('rule 5: a confirmation token still works just before 7 days', async () => {
    const { token } = await joinAndGetToken();
    await setClock(after(7 * day - minute));
    expect((await confirm(token)).memberStatus).toBe('CONFIRMED');
  });
});

describe('rule 6: expiry is checked in code', () => {
  test('rule 6: an expired confirmation token is refused while its item still exists', async () => {
    const { person, token } = await joinAndGetToken();
    await setClock(after(7 * day + minute));
    expect(withKey(await storedItems(), `TOKEN#${sha256(token)}`)).toHaveLength(1);

    const reply = await call('confirmMember', { body: { token } });

    expect(reply.status).toBe(410);
    expect(errorOf(reply).code).toBe('TOKEN_EXPIRED');
    expect((await memberByEmail(person.email)).status).toBe('PENDING');
    await expectConsistentSeats({ reserved: 0, waiting: 0 });
  });

  test('rule 6: a seat token ends with the event day in Philippine time', async () => {
    const { seatToken } = await joinAndConfirm();
    await setClock('2027-01-22T15:59:00.000Z'); // 23:59 in the Philippines
    expect((await viewSeat(seatToken)).status).toBe('RESERVED');

    await setClock('2027-01-22T16:01:00.000Z'); // 00:01 on January 23
    for (const route of ['viewSeat', 'cancelSeat'] as const) {
      const reply = await call(route, { body: { token: seatToken } });
      expect(reply.status).toBe(410);
      expect(errorOf(reply).code).toBe('TOKEN_EXPIRED');
    }
    await expectConsistentSeats({ reserved: 1, waiting: 0 });
  });
});

describe('rule 7: opening a link changes nothing', () => {
  // The browser half of this rule is in e2e/member-journey.spec.ts.
  test('rule 7: GET requests with a token do not confirm or cancel', async () => {
    const pending = await joinAndGetToken();
    const seated = await joinAndConfirm();
    for (const [path, token] of [
      ['/api/members/confirm', pending.token],
      ['/api/registrations/cancel', seated.seatToken],
    ] as const) {
      for (const address of [`${path}?token=${token}`, `${path}/${token}`, path]) {
        expect((await request('GET', address)).status).toBeGreaterThanOrEqual(400);
      }
    }
    expect((await memberByEmail(pending.person.email)).status).toBe('PENDING');
    expect((await viewSeat(seated.seatToken)).status).toBe('RESERVED');
  });

  test('rule 7: looking at a seat does not change it', async () => {
    const { seatToken } = await joinAndConfirm();
    for (let time = 0; time < 3; time += 1) {
      expect((await viewSeat(seatToken)).status).toBe('RESERVED');
    }
    await expectConsistentSeats({ reserved: 1, waiting: 0 });
  });
});

describe('rule 8: unconfirmed members are deleted after 7 days', () => {
  test('rule 8: cleanup deletes the member and the email lock, and only when they are old', async () => {
    const old = await joinAndGetToken();
    const confirmed = await joinAndConfirm();
    await setClock(after(2 * day));
    const recent = await joinAndGetToken();
    const lock = (email: string) => `EMAIL#${sha256(normalizeEmail(email))}`;

    await setClock(after(7 * day - minute));
    await runCleanup();
    expect(await allMembers()).toHaveLength(3);

    await setClock(after(7 * day + minute));
    await runCleanup();

    const left = (await allMembers()).map(({ email }) => email).sort();
    expect(left).toEqual([confirmed.person.email, recent.person.email].sort());
    const items = await storedItems();
    expect(withKey(items, 'MEMBER#', 'PROFILE')).toHaveLength(2);
    expect(withKey(items, lock(old.person.email))).toHaveLength(0);
    expect(withKey(items, lock(recent.person.email), 'LOCK')).toHaveLength(1);
    expect(withKey(items, lock(confirmed.person.email), 'LOCK')).toHaveLength(1);
    expect(JSON.stringify(items)).not.toContain(old.person.email);
    await expectConsistentSeats({ reserved: 1, waiting: 0 });
  });

  test('rule 8: a deleted person can sign up again', async () => {
    const { person } = await joinAndGetToken();
    await setClock(after(8 * day));
    await runCleanup();
    await ok('joinMember', { body: person });
    const mail = await waitForMail(person.email, 'confirmMembership', 2);
    expect((await confirm(tokenFrom(mail))).memberStatus).toBe('CONFIRMED');
  });

  test('rule 8: signing up again while unconfirmed restarts the 7 days', async () => {
    const { person } = await joinAndGetToken();
    await setClock(after(5 * day));
    await ok('joinMember', { body: person });
    const mail = await waitForMail(person.email, 'confirmMembership', 2);
    await setClock(after(9 * day));
    await runCleanup();
    expect((await confirm(tokenFrom(mail))).memberStatus).toBe('CONFIRMED');
  });
});

describe('rule 9: repeating a request is safe', () => {
  test('rule 9: the same email in any spelling makes one member', async () => {
    const { person } = await joinAndGetToken();
    for (const email of [person.email, person.email.toUpperCase(), `  ${person.email} `]) {
      await ok('joinMember', { body: { ...person, email } });
    }
    expect(await allMembers()).toHaveLength(1);
    expect(withKey(await storedItems(), 'EMAIL#', 'LOCK')).toHaveLength(1);
  });

  test('rule 9: ten simultaneous sign-ups with one email make one member', async () => {
    const person = joinRequest();
    await Promise.all(Array.from({ length: 10 }, () => ok('joinMember', { body: person })));
    expect(await allMembers()).toHaveLength(1);
    expect(withKey(await storedItems(), 'MEMBER#', 'PROFILE')).toHaveLength(1);
    expect(withKey(await storedItems(), 'EMAIL#', 'LOCK')).toHaveLength(1);
  });

  test('rule 9: repeating a confirmation gives the same seat once', async () => {
    const { token } = await joinAndGetToken();
    const first = await confirm(token);
    const second = await confirm(token);
    expect(first).toMatchObject({ alreadyConfirmed: false, seat: { status: 'RESERVED' } });
    expect(second).toMatchObject({ alreadyConfirmed: true, seat: { status: 'RESERVED' } });
    expect((await listMembers()).confirmedTotal).toBe(1);
    await expectConsistentSeats({ reserved: 1, waiting: 0 });
  });

  test('rule 9: ten simultaneous confirmations take one seat', async () => {
    const { token } = await joinAndGetToken();
    const results = await Promise.all(Array.from({ length: 10 }, () => confirm(token)));
    expect(new Set(results.map(({ seat }) => seat?.status))).toEqual(new Set(['RESERVED']));
    expect(results.filter(({ alreadyConfirmed }) => !alreadyConfirmed)).toHaveLength(1);
    expect((await listMembers()).confirmedTotal).toBe(1);
    await expectConsistentSeats({ reserved: 1, waiting: 0 });
  });

  test('rule 9: cancelling ten times at once promotes one person', async () => {
    await reset({ limit: 1 });
    const seated = await joinAndConfirm();
    const waiting: Awaited<ReturnType<typeof joinAndConfirm>>[] = [];
    for (let index = 1; index <= 3; index += 1) {
      await setClock(after(index * minute));
      waiting.push(await joinAndConfirm());
    }

    const seats = await Promise.all(Array.from({ length: 10 }, () => cancelSeat(seated.seatToken)));
    seats.push(await cancelSeat(seated.seatToken));

    for (const seat of seats) expect(seat.status).toBe('CANCELLED');
    await expectConsistentSeats({ reserved: 1, waiting: 2 });
    await waitForMail(waiting[0]!.person.email, 'seatAvailable');
    const promoted = await Promise.all(
      waiting.map(({ person }) => mailTo(person.email, 'seatAvailable')),
    );
    expect(promoted.map((mails) => mails.length)).toEqual([1, 0, 0]);
  });

  test('rule 9: confirming again after cancelling does not take a new seat', async () => {
    const { confirmToken, seatToken } = await joinAndConfirm();
    await cancelSeat(seatToken);
    const again = await call('confirmMember', { body: { token: confirmToken } });
    expect(again.status).toBe(200);
    expect(again.json).toMatchObject({ alreadyConfirmed: true });
    await expectConsistentSeats({ reserved: 0, waiting: 0 });
  });

  test('rule 9: deleting a member twice succeeds and frees the seat once', async () => {
    const { person } = await joinAndConfirm();
    await joinAndConfirm();
    const options = {
      params: { id: (await memberByEmail(person.email)).memberId },
      accessToken: await signIn('lead'),
    };
    await ok('deleteMember', options);
    await ok('deleteMember', options);
    await expectConsistentSeats({ reserved: 1, waiting: 0 });
  });

  test('rule 9: a confirmed member who signs up again keeps their details', async () => {
    const { person } = await joinAndConfirm({ fullName: 'Amihan Halimbawa' });
    const before = await memberByEmail(person.email);

    await join({ email: person.email, fullName: 'Somebody Else', attendKickoff: false });

    const mail = await waitForMail(person.email, 'alreadyRegistered');
    expect(mail.text).toContain('Amihan Halimbawa');
    expect(mail.text).not.toContain('Somebody Else');
    expect(await memberByEmail(person.email)).toEqual(before);
    expect(await mailTo(person.email, 'confirmMembership')).toHaveLength(1);
    await expectConsistentSeats({ reserved: 1, waiting: 0 });
  });
});
