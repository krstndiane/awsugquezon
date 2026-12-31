import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { ApiFailure } from '../domain/failure.ts';
import type { Store } from './store.ts';

/** Someone else changed the data between our read and our write. */
export class LostRace extends Error {}

/** Every retry failed. Nothing is saved, or the next attempt will find what was saved. */
export class RetriesUsedUp extends ApiFailure {
  /** True if the last attempt lost a race, false if DynamoDB was busy. */
  readonly lostRace: boolean;

  constructor(lostRace: boolean) {
    super('SERVICE_UNAVAILABLE');
    this.lostRace = lostRace;
  }
}

const raceReasons = new Set(['None', 'ConditionalCheckFailed', 'TransactionConflict']);
const busyReasons = new Set(['ThrottlingError', 'ProvisionedThroughputExceeded']);
const busyErrors = new Set([
  'InternalServerError',
  'ProvisionedThroughputExceededException',
  'RequestLimitExceeded',
  'ServiceUnavailable',
  'ThrottlingException',
  'TimeoutError',
  'TransactionInProgressException',
]);

/** Whether a new attempt can succeed, and why this one did not. Null for every other error. */
function retryReason(error: unknown): 'race' | 'busy' | null {
  if (!(error instanceof Error)) return null;
  if (error instanceof TransactionCanceledException) {
    const reasons = (error.CancellationReasons ?? []).map(({ Code }) => Code ?? 'None');
    if (reasons.length === 0) return null;
    if (reasons.every((reason) => raceReasons.has(reason))) return 'race';
    // Any other reason, such as ValidationError, would fail again.
    return reasons.every((reason) => raceReasons.has(reason) || busyReasons.has(reason))
      ? 'busy'
      : null;
  }
  if (error instanceof LostRace || error.name === 'TransactionConflictException') return 'race';
  return busyErrors.has(error.name) ? 'busy' : null;
}

/** True if the same request can succeed later. AbortError means the deadline passed. */
export const isTemporary = (error: unknown) =>
  retryReason(error) !== null || (error instanceof Error && error.name === 'AbortError');

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Runs "read, decide, write in one transaction" again when the write lost a race or DynamoDB was
 * busy. `attempt` must read everything it decides on. Stops at the request's deadline, or sooner
 * with `until`. The growing pauses matter: when many people compete for one seat, retrying at once
 * only makes more attempts fail.
 */
export async function retryLostRaces<T>(
  store: Pick<Store, 'deadline'>,
  attempt: () => Promise<T>,
  { until = store.deadline, longestPauseMs = 2000 } = {},
): Promise<T> {
  for (let tries = 0; ; tries++) {
    let reason: 'race' | 'busy';
    try {
      return await attempt();
    } catch (error) {
      const found = retryReason(error);
      if (!found) throw error;
      reason = found;
    }
    const wait = Math.random() * Math.min(longestPauseMs, 20 * 2 ** tries);
    if (performance.now() + wait >= until) throw new RetriesUsedUp(reason === 'race');
    await pause(wait);
  }
}
