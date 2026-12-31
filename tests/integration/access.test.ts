/** Who the API itself refuses, whatever the website shows. */
import { roles, routes, type Role, type RouteName } from '@cloud-quezon/contract';
import { beforeEach, describe, expect, test } from 'vitest';
import {
  allMembers,
  call,
  errorOf,
  eventId,
  joinAndConfirm,
  memberByEmail,
  reset,
  signIn,
  type CallOptions,
} from '../support/api.ts';
import { joinRequest } from '../support/people.ts';

const routeNames = Object.keys(routes) as RouteName[];
const rolesFor = (name: RouteName): readonly Role[] | null => {
  const { access } = routes[name];
  return typeof access === 'string' ? null : access;
};
const adminRoutes = routeNames.filter((name) => rolesFor(name));

let person: Awaited<ReturnType<typeof joinAndConfirm>>;
let options: Partial<Record<RouteName, CallOptions>>;

beforeEach(async () => {
  await reset();
  person = await joinAndConfirm();
  options = {
    joinMember: { body: joinRequest() },
    confirmMember: { body: { token: person.confirmToken } },
    viewSeat: { body: { token: person.seatToken } },
    cancelSeat: { body: { token: person.seatToken } },
    listEventRegistrations: { params: { id: eventId } },
    deleteMember: { params: { id: (await memberByEmail(person.person.email)).memberId } },
  };
});

const expectNothingLeakedOrChanged = async (text: string) => {
  expect(text).not.toContain(person.person.email);
  expect(text).not.toContain(person.person.fullName);
  expect((await allMembers()).map(({ email }) => email)).toEqual([person.person.email]);
};

test('the organizer routes are the four the brief lists', () => {
  expect(adminRoutes).toHaveLength(4);
});

describe.each(adminRoutes)('%s', (name) => {
  test(`${name} refuses a signed-out visitor with 401`, async () => {
    const reply = await call(name, options[name]);
    expect(reply.status).toBe(401);
    await expectNothingLeakedOrChanged(reply.text);
  });

  test(`${name} refuses made-up and altered access tokens with 401`, async () => {
    const [header, payload, signature = ''] = (await signIn('lead')).split('.');
    const unsigned = [
      { alg: 'none', typ: 'JWT' },
      { sub: 'someone', 'cognito:groups': ['lead'], exp: 4102444800 },
    ].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url'));
    const forged = [
      'made-up',
      `${unsigned.join('.')}.`,
      `${header}.${payload}.${signature.split('').reverse().join('')}x`,
    ];
    for (const accessToken of forged) {
      const reply = await call(name, { ...options[name], accessToken });
      expect(reply.status).toBe(401);
      await expectNothingLeakedOrChanged(reply.text);
    }
  });

  test(`${name} refuses a signed-in person without a role with 403`, async () => {
    const reply = await call(name, { ...options[name], accessToken: await signIn() });
    expect(reply.status).toBe(403);
    expect(errorOf(reply).code).toBe('FORBIDDEN');
    await expectNothingLeakedOrChanged(reply.text);
  });

  test.each(roles)(`${name} checks the role %s`, async (role) => {
    const allowed = rolesFor(name)!.includes(role);
    const reply = await call(name, { ...options[name], accessToken: await signIn(role) });
    if (allowed) {
      expect(reply.status).toBe(routes[name].success.status);
    } else {
      expect(reply.status).toBe(403);
      expect(errorOf(reply).code).toBe('FORBIDDEN');
      await expectNothingLeakedOrChanged(reply.text);
    }
  });
});

test('the role organizer may not export or delete', () => {
  expect(adminRoutes.filter((name) => !rolesFor(name)!.includes('organizer')).sort()).toEqual([
    'deleteMember',
    'exportMembers',
  ]);
});

test.each(routeNames)('%s refuses a request that did not come through CloudFront', async (name) => {
  const accessToken = rolesFor(name) ? await signIn('lead') : undefined;
  const reply = await call(name, {
    ...options[name],
    accessToken,
    headers: { 'x-local-direct': '1' },
  });
  expect(reply.status).toBe(403);
  expect(errorOf(reply).code).toBe('FORBIDDEN');
  await expectNothingLeakedOrChanged(reply.text);

  const guessed = await call(name, {
    ...options[name],
    accessToken,
    headers: { 'x-local-direct': '1', 'x-origin-verify': 'guess' },
  });
  expect(guessed.status).toBe(403);
  await expectNothingLeakedOrChanged(guessed.text);
});
