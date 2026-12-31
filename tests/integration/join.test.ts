/** The membership form, the emails and what the public API gives away. */
import { readFile } from 'node:fs/promises';
import { form, privacyNoticeVersion } from '@cloud-quezon/content';
import { emails, type EmailName } from '@cloud-quezon/content/emails';
import { beforeEach, describe, expect, test } from 'vitest';
import {
  allMembers,
  call,
  cancelSeat,
  confirm,
  errorOf,
  join,
  joinAndConfirm,
  joinAndGetToken,
  kickoff,
  memberByEmail,
  ok,
  reset,
  setClock,
} from '../support/api.ts';
import { apiLogFile, siteOrigin } from '../support/env.ts';
import { allMail, linkFrom, mailTo, tokenFrom, waitForMail } from '../support/mail.ts';
import { joinRequest } from '../support/people.ts';

beforeEach(() => reset());

describe('membership form', () => {
  const required = [
    'fullName',
    'email',
    'occupation',
    'organization',
    'municipality',
    'awsExperience',
    'isUnder18',
    'attendKickoff',
    'privacyConsent',
  ] as const;

  test.each(required)('the server refuses a form without %s', async (field) => {
    const body: Record<string, unknown> = { ...joinRequest() };
    delete body[field];
    const reply = await call('joinMember', { body });
    expect(reply.status).toBe(400);
    expect(errorOf(reply)).toMatchObject({
      code: 'VALIDATION_FAILED',
      fields: { [field]: 'required' },
    });
    expect(await allMembers()).toEqual([]);
  });

  test.each([
    ['fullName', 'A', 'tooShort'],
    ['fullName', 'A'.repeat(101), 'tooLong'],
    ['fullName', '    ', 'required'],
    ['email', 'not-an-address', 'invalid'],
    ['occupation', 'astronaut', 'invalid'],
    ['organization', 'A'.repeat(121), 'tooLong'],
    ['municipality', 'manila', 'invalid'],
    ['awsExperience', 'expert', 'invalid'],
    ['topicInterest', 'A'.repeat(201), 'tooLong'],
    ['isUnder18', 'no', 'invalid'],
    ['privacyConsent', false, 'required'],
  ])('the server refuses %s with a wrong value (case %#)', async (field, value, code) => {
    const reply = await call('joinMember', { body: { ...joinRequest(), [field]: value } });
    expect(reply.status).toBe(400);
    expect(errorOf(reply).fields).toEqual({ [field]: code });
    expect(await allMembers()).toEqual([]);
  });

  test.each(['', '{', '[]', 'null', '"text"'])(
    'a body of %j is a validation error',
    async (rawBody) => {
      for (const route of ['joinMember', 'confirmMember', 'viewSeat', 'cancelSeat'] as const) {
        const reply = await call(route, { rawBody });
        expect(reply.status).toBe(400);
        expect(errorOf(reply).code).toBe('VALIDATION_FAILED');
      }
    },
  );

  test('the longest allowed values, ñ and extra spaces are saved correctly', async () => {
    // "ñ" typed as two characters counts as one after normalizing.
    const { person } = await joinAndGetToken({
      fullName: ` ${'n\u0303'.repeat(50)}   ${'a'.repeat(49)} `,
      organization: 'Ñ'.repeat(120),
      topicInterest: 'a'.repeat(200),
    });
    expect(await memberByEmail(person.email)).toMatchObject({
      fullName: `${'ñ'.repeat(50)} ${'a'.repeat(49)}`,
      organization: 'Ñ'.repeat(120),
      topicInterest: 'a'.repeat(200),
    });
  });

  test('consent is saved with the notice version and time, and updates stay off by default', async () => {
    await setClock('2027-01-09T01:00:00.000Z');
    const person = await join();
    expect(await memberByEmail(person.email)).toMatchObject({
      status: 'PENDING',
      privacyNoticeVersion,
      privacyConsentAt: '2027-01-09T01:00:00.000Z',
      emailUpdates: false,
      confirmedAt: null,
    });
  });

  test('a filled spam trap gets the normal answer and saves nothing', async () => {
    const person = joinRequest();
    const normal = await call('joinMember', { body: person });
    const bot = joinRequest();
    const trapped = await call('joinMember', { body: { ...bot, website: 'https://example.com' } });
    expect({ status: trapped.status, json: trapped.json }).toEqual({
      status: 202,
      json: normal.json,
    });
    expect((await allMembers()).map(({ email }) => email)).toEqual([person.email]);
    // An email sent later has arrived, so one for the bot would have too.
    await join().then((later) => waitForMail(later.email, 'confirmMembership'));
    expect(await mailTo(bot.email)).toEqual([]);
  });
});

describe('nobody can find out who is registered', () => {
  test('new, unconfirmed and confirmed addresses get the same answer', async () => {
    const pending = await joinAndGetToken();
    const confirmed = await joinAndConfirm();
    const replies = await Promise.all(
      [joinRequest(), pending.person, confirmed.person].map((body) => call('joinMember', { body })),
    );
    for (const reply of replies) {
      expect(reply.status).toBe(202);
      expect(reply.text).toBe(replies[0]!.text);
      expect([...reply.headers.keys()].sort()).toEqual([...replies[0]!.headers.keys()].sort());
    }
  });

  test('the answer takes the same time for new, unconfirmed and confirmed addresses', async () => {
    const pending = await joinAndGetToken();
    const confirmed = await joinAndConfirm();
    const times = { new: [] as number[], pending: [] as number[], confirmed: [] as number[] };
    const time = async (kind: keyof typeof times, body: object) => {
      const begin = performance.now();
      await ok('joinMember', { body });
      times[kind].push(performance.now() - begin);
    };
    // Taking turns spreads any slow moment of this computer over all three.
    for (let round = 0; round < 9; round += 1) {
      await time('new', joinRequest());
      await time('pending', pending.person);
      await time('confirmed', confirmed.person);
    }
    const medians = Object.values(times).map((values) => values.sort((a, b) => a - b)[4]!);
    // "Obvious timing" (docs/INTERFACES.md): 50 ms is far more than a fixed answer time varies.
    expect(Math.max(...medians) - Math.min(...medians)).toBeLessThan(50);
  });

  test('answers to a token contain no name or email address', async () => {
    const { person, confirmToken, seatToken } = await joinAndConfirm({ fullName: 'Amihan Lihim' });
    for (const [route, token] of [
      ['confirmMember', confirmToken],
      ['viewSeat', seatToken],
      ['cancelSeat', seatToken],
    ] as const) {
      const { text } = await call(route, { body: { token } });
      expect(text).not.toContain(person.email);
      expect(text).not.toContain('Amihan');
    }
  });

  test('names, emails and tokens are not in the server log', async () => {
    const secret = { fullName: 'Lihim Napakalihim', organization: 'Lihim na Samahan' };
    const { person, confirmToken, seatToken } = await joinAndConfirm(secret);
    await cancelSeat(seatToken);
    await call('joinMember', { body: { ...person, municipality: 'nowhere' } });
    await call('joinMember', { rawBody: `{"email":"${person.email}"` });
    await call('confirmMember', { body: { token: `${confirmToken.slice(1)}0` } });
    await new Promise((resolve) => setTimeout(resolve, 500));
    const log = await readFile(apiLogFile, 'utf8');
    for (const text of [...Object.values(secret), person.email, confirmToken, seatToken]) {
      expect(log.includes(text), 'personal data or a token is in the log').toBe(false);
    }
  });
});

describe('emailed links', () => {
  test.each(['', 'abc', 'x'.repeat(64), '0'.repeat(64), 'A'.repeat(64), 12, null])(
    'a damaged or unknown token (%j) is refused',
    async (token) => {
      for (const route of ['confirmMember', 'viewSeat', 'cancelSeat'] as const) {
        const reply = await call(route, { body: { token } });
        expect(reply.status).toBe(400);
        expect(errorOf(reply).code).toBe('TOKEN_INVALID');
      }
    },
  );

  test('signing up again while unconfirmed replaces the details, and only the newest link works', async () => {
    const first = await joinAndGetToken({ fullName: 'Amihan Una' });
    await join({ email: first.person.email, fullName: 'Amihan Ikalawa' });
    const newest = tokenFrom(await waitForMail(first.person.email, 'confirmMembership', 2));

    const reply = await call('confirmMember', { body: { token: first.token } });
    expect(errorOf(reply).code).toBe('TOKEN_INVALID');
    expect((await confirm(newest)).memberStatus).toBe('CONFIRMED');
    expect((await memberByEmail(first.person.email)).fullName).toBe('Amihan Ikalawa');
  });

  test('without a kickoff request there is no seat', async () => {
    const { person, token } = await joinAndGetToken({ attendKickoff: false });
    expect((await confirm(token)).seat).toBeNull();
    expect((await kickoff()).placesLeft).toBe(120);
    expect(await mailTo(person.email, 'seatReserved')).toEqual([]);
  });

  test('a closed event gives no seat but still confirms the member', async () => {
    await reset({ status: 'CLOSED' });
    expect((await kickoff()).status).toBe('CLOSED');
    const { token } = await joinAndGetToken();
    expect(await confirm(token)).toEqual({
      memberStatus: 'CONFIRMED',
      alreadyConfirmed: false,
      seat: null,
    });
    expect((await kickoff()).placesLeft).toBe(120);
  });
});

test('all six emails use the agreed text and a working link', async () => {
  await reset({ limit: 1 });
  const first = await joinAndConfirm();
  const second = await joinAndConfirm();
  await cancelSeat(first.seatToken);
  await waitForMail(second.person.email, 'seatAvailable');
  await ok('joinMember', { body: second.person });
  await waitForMail(second.person.email, 'alreadyRegistered');
  await waitForMail(first.person.email, 'seatCancelled');

  const mails = await allMail();
  const names = Object.keys(emails) as EmailName[];
  expect(new Set(mails.map(({ template }) => template))).toEqual(new Set(names));
  for (const mail of mails) {
    const agreed = emails[mail.template];
    const fixed = (text: string) => text.split(/\{\{\w+\}\}/).filter((part) => part.trim());
    for (const part of fixed(agreed.text)) expect(mail.text).toContain(part);
    for (const part of fixed(agreed.subject)) expect(mail.subject).toContain(part);
    expect(mail.subject + mail.text).not.toMatch(/\{\{|undefined|null|\[object/);
    if (/confirmUrl|seatUrl/.test(agreed.text)) {
      const page = agreed.text.includes('confirmUrl') ? '/confirm' : '/seat';
      expect(linkFrom(mail).startsWith(`${siteOrigin}${page}`)).toBe(true);
    }
  }
});

test('the form text and the contract offer the same answers', async () => {
  // Every option a person can pick must be accepted by the real API.
  for (const municipality of Object.keys(form.fields.municipality.options)) {
    const reply = await call('joinMember', {
      body: { ...joinRequest(), municipality, attendKickoff: false },
    });
    expect(reply.status, municipality).toBe(202);
  }
});
