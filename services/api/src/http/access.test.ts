import { expect, test } from 'vitest';
import { readGroups, requireOrigin, requireRole } from './access.ts';

test('reads the group list exactly', () => {
  expect(readGroups('[lead technical]')).toEqual(['lead', 'technical']);
  expect(readGroups('[lead]')).toEqual(['lead']);
  expect(readGroups('lead')).toEqual(['lead']);
  expect(readGroups('[]')).toEqual([]);
  expect(readGroups(undefined)).toEqual([]);
  expect(readGroups('[x,lead]')).toEqual(['x,lead']);
});

test('needs a user id and one whole matching group', () => {
  const allowed = ['lead', 'technical'] as const;
  const role = (groups: string) => () =>
    requireRole({ sub: 'user-1', 'cognito:groups': groups }, allowed);
  expect(role('[organizer technical]')()).toBe('user-1');
  for (const groups of ['[organizer]', '[leader]', '[misleading]', '[x,lead]', '[LEAD]', '']) {
    expect(role(groups)).toThrow('FORBIDDEN');
  }
  expect(() => requireRole({ 'cognito:groups': '[lead]' }, allowed)).toThrow('UNAUTHENTICATED');
  expect(() => requireRole(undefined, allowed)).toThrow('UNAUTHENTICATED');
});

test('the origin header must match, and an empty secret never does', () => {
  expect(() => requireOrigin('secret', 'secret')).not.toThrow();
  for (const header of [undefined, '', 'Secret', 'secret ']) {
    expect(() => requireOrigin(header, 'secret')).toThrow('FORBIDDEN');
  }
  expect(() => requireOrigin('', '')).toThrow('Missing origin secret');
});
