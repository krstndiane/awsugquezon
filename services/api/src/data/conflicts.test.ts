import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { expect, test, vi } from 'vitest';
import { LostRace, retryLostRaces } from './conflicts.ts';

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
  expect(await retryLostRaces(attempt)).toBe('done');
  expect(attempt).toHaveBeenCalledTimes(4);
});

test('passes on every other error at once', async () => {
  for (const error of [cancelled('ValidationError'), cancelled(), new Error('other')]) {
    const attempt = vi.fn<() => Promise<void>>().mockRejectedValue(error);
    await expect(retryLostRaces(attempt)).rejects.toBe(error);
    expect(attempt).toHaveBeenCalledTimes(1);
  }
});

test('gives up in the end and asks the person to try again', async () => {
  const attempt = () => Promise.reject(cancelled('TransactionConflict'));
  await expect(retryLostRaces(attempt, 50)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
});
