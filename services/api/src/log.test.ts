import { expect, test } from 'vitest';
import { errorCode } from './log.ts';

test('logs only names it knows', () => {
  expect(errorCode(new TypeError('x'))).toBe('TypeError');
  const named = Object.assign(new Error('x'), { name: 'tala@example.com' });
  for (const error of [
    named,
    new Error('x'),
    'tala@example.com',
    undefined,
    { name: 'TypeError' },
  ]) {
    expect(errorCode(error)).toBe('UnknownError');
  }
});
