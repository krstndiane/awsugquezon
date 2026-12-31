import { describe, expect, test } from 'vitest';
import {
  buildTokenLink,
  joinRequestSchema,
  listMembersQuerySchema,
  municipalities,
  normalizeEmail,
  readTokenFromHash,
  toApiError,
  toFieldErrors,
} from './index.ts';
import { mockCommonErrors, mockJoinRequest, mockResponses, mockToken } from './mocks.ts';

const errorsFor = (input: unknown) => {
  const result = joinRequestSchema.safeParse(input);
  return result.success ? null : toFieldErrors(result.error);
};

describe('membership form', () => {
  test('cleans up text and keeps the email as typed', () => {
    const result = joinRequestSchema.parse({
      ...mockJoinRequest,
      fullName: '  Liwayway \n  Pen\u0303aflor ',
      email: ' Liwayway@Example.com ',
      organization: '\tSample  School ',
    });
    expect(result).toMatchObject({
      fullName: 'Liwayway Pe\u00F1aflor',
      email: 'Liwayway@Example.com',
      organization: 'Sample School',
    });
    expect(normalizeEmail(' Liwayway@Example.com ')).toBe('liwayway@example.com');
  });

  test('email updates are off unless chosen, and the topic is optional', () => {
    const required = { ...mockJoinRequest };
    delete required.emailUpdates;
    delete required.topicInterest;
    expect(joinRequestSchema.parse(required).emailUpdates).toBe(false);
    expect(errorsFor({ ...required, topicInterest: '' })).toBeNull();
  });

  test('every missing required field is reported', () => {
    const fields = [
      'fullName',
      'email',
      'occupation',
      'organization',
      'municipality',
      'awsExperience',
      'age',
      'attendKickoff',
      'privacyConsent',
    ];
    const required = Object.fromEntries(fields.map((field) => [field, 'required']));
    expect(errorsFor({})).toEqual(required);
    const blank = Object.fromEntries(fields.map((field) => [field, '']));
    expect(errorsFor(blank)).toEqual(required);
  });

  test.each([
    ['fullName', 'A', 'tooShort'],
    ['fullName', ' A ', 'tooShort'],
    ['fullName', '   ', 'required'],
    ['fullName', 'a'.repeat(101), 'tooLong'],
    ['email', 'not an email', 'invalid'],
    ['email', `${'a'.repeat(250)}@example.com`, 'invalid'],
    ['occupation', 'pilot', 'invalid'],
    ['organization', 'a'.repeat(121), 'tooLong'],
    ['municipality', 'Lucena City', 'invalid'],
    ['topicInterest', 'a'.repeat(201), 'tooLong'],
    ['age', 'twenty', 'invalid'],
    ['age', '20', 'invalid'],
    ['age', 0, 'invalid'],
    ['age', -5, 'invalid'],
    ['age', 121, 'invalid'],
    ['age', 17.5, 'invalid'],
    ['age', null, 'required'],
    ['privacyConsent', false, 'required'],
  ])('%s: %j gives %s', (field, value, code) => {
    expect(errorsFor({ ...mockJoinRequest, [field]: value })).toEqual({ [field]: code });
  });

  test('a filled spam trap passes, so the API can answer it like any other request', () => {
    expect(joinRequestSchema.parse({ ...mockJoinRequest, website: 'spam' }).website).toBe('spam');
  });

  test('a body that is not an object has no field errors', () => {
    expect(errorsFor('text')).toEqual({});
  });

  test('has 39 municipalities, 2 cities and "outside_quezon", without repeats', () => {
    expect(new Set(municipalities).size).toBe(42);
    expect(municipalities).toHaveLength(42);
  });
});

test('the member list query reads text values and has a default page size', () => {
  expect(listMembersQuerySchema.parse({}).limit).toBe(50);
  expect(listMembersQuerySchema.parse({ limit: '10' }).limit).toBe(10);
});

describe('emailed links', () => {
  test('carry the token after #, where servers and logs cannot see it', () => {
    const link = new URL(buildTokenLink('https://example.org', '/seat', mockToken));
    expect(link.pathname + link.search).toBe('/seat');
    expect(readTokenFromHash(link.hash)).toBe(mockToken);
  });

  test.each(['', '#', '#token=', `#token=${mockToken.slice(0, 31)}`, `#other=${mockToken}`])(
    'damaged hash %j gives null',
    (hash) => {
      expect(readTokenFromHash(hash)).toBeNull();
    },
  );
});

describe('toApiError', () => {
  test('returns our own errors unchanged', () => {
    const { status, body } = mockResponses.joinMember.validationError;
    expect(toApiError(status, body)).toEqual(body.error);
  });

  test.each([
    [401, mockResponses.listMembers.signedOut.body, 'UNAUTHENTICATED'],
    [429, mockCommonErrors.rateLimited.body, 'RATE_LIMITED'],
    [503, mockCommonErrors.unavailable.body, 'SERVICE_UNAVAILABLE'],
    [403, undefined, 'FORBIDDEN'],
    [413, undefined, 'VALIDATION_FAILED'],
    [502, undefined, 'INTERNAL_ERROR'],
  ])('reads a %i from outside our code', (status, body, code) => {
    expect(toApiError(status, body)).toMatchObject({ code, fields: {} });
  });
});

test('the mock CSV is safe to open and complete', () => {
  const lines = mockResponses.exportMembers.file.body.split('\r\n');
  expect(lines[0]).toMatch(/^\uFEFFmemberId,status,fullName,email,/);
  expect(lines).toHaveLength(5);
  expect(lines[2]).toContain('"Hosting a website, serverless"');
  expect(lines[3]).toContain(",'=Security,");
});
