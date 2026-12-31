import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { ApiFailure } from '../domain/failure.ts';

/** Someone else changed the data between our read and our write. */
export class LostRace extends Error {}

const raceCodes = new Set(['None', 'ConditionalCheckFailed', 'TransactionConflict']);

const isLostRace = (error: unknown) =>
  error instanceof LostRace ||
  (error instanceof TransactionCanceledException &&
    !!error.CancellationReasons?.length &&
    error.CancellationReasons.every(({ Code }) => raceCodes.has(Code ?? 'None')));

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Runs "read, decide, write in one transaction" again whenever the write lost a race.
 * `attempt` must read everything it decides on. Gives up with SERVICE_UNAVAILABLE, having changed
 * nothing, before the 30-second limit of API Gateway. The growing pauses matter: when many people
 * compete for one seat, retrying at once only makes more attempts fail.
 */
export async function retryLostRaces<T>(
  attempt: () => Promise<T>,
  timeLimitMs = 20_000,
): Promise<T> {
  const deadline = performance.now() + timeLimitMs;
  for (let tries = 0; ; tries++) {
    try {
      return await attempt();
    } catch (error) {
      if (!isLostRace(error)) throw error;
      if (performance.now() >= deadline) throw new ApiFailure('SERVICE_UNAVAILABLE');
    }
    await pause(Math.random() * Math.min(2000, 20 * 2 ** tries));
  }
}
