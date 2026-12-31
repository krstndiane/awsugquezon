import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { expect, test, vi } from 'vitest';
import { isTemporary, LostRace, RetriesUsedUp, retryLostRaces } from './conflicts.ts';

const request = (ms = 5000) => ({ deadline: performance.now() + ms });
const named = (name: string) => Object.assign(new Error('x'), { name });

const cancelled = (...codes: string[]) =>
  new TransactionCanceledException({
    message: 'cancelled',
    $metadata: {},
    CancellationReasons: codes.map((Code) => ({ Code })),
  });

// DynamoDB Local never reports TransactionConflict, so it is imitated here.
test('tries again after conflicts and failed conditions', async () => {
  const attempt = vi
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(cancelled('None', 'TransactionConflict'))
    .mockRejectedValueOnce(cancelled('ConditionalCheckFailed', 'None'))
    .mockRejectedValueOnce(new LostRace())
    .mockResolvedValue('done');
  expect(await retryLostRaces(request(), attempt)).toBe('done');
  expect(attempt).toHaveBeenCalledTimes(4);
});

test('tries again when DynamoDB is busy', async () => {
  for (const error of [
    cancelled('ThrottlingError', 'None'),
    cancelled('ProvisionedThroughputExceeded', 'ConditionalCheckFailed'),
    named('InternalServerError'),
    named('ThrottlingException'),
    named('TransactionConflictException'),
    named('TimeoutError'),
  ]) {
    const attempt = vi.fn<() => Promise<string>>().mockRejectedValueOnce(error);
    attempt.mockResolvedValue('done');
    expect(await retryLostRaces(request(), attempt)).toBe('done');
    expect(isTemporary(error)).toBe(true);
  }
});

test('says whether the last attempt lost a race or DynamoDB was busy', async () => {
  for (const [error, lostRace] of [
    [cancelled('ConditionalCheckFailed'), true],
    [cancelled('ThrottlingError', 'TransactionConflict'), false],
  ] as const) {
    const result = retryLostRaces(request(30), () => Promise.reject(error));
    await expect(result).rejects.toBeInstanceOf(RetriesUsedUp);
    await expect(result).rejects.toMatchObject({ lostRace });
  }
});

test('passes on every other error at once', async () => {
  for (const error of [
    cancelled('ValidationError', 'ThrottlingError'),
    cancelled(),
    new Error('other'),
  ]) {
    const attempt = vi.fn<() => Promise<void>>().mockRejectedValue(error);
    await expect(retryLostRaces(request(), attempt)).rejects.toBe(error);
    expect(attempt).toHaveBeenCalledTimes(1);
  }
});

test('gives up in the end and asks the person to try again', async () => {
  const attempt = () => Promise.reject(cancelled('TransactionConflict'));
  await expect(retryLostRaces(request(50), attempt)).rejects.toMatchObject({
    code: 'SERVICE_UNAVAILABLE',
  });
});
