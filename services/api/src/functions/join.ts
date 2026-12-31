import { pages } from '@cloud-quezon/content/pages';
import type { Store, Table } from '../data/store.ts';
import { ApiFailure } from '../domain/failure.ts';
import { join } from '../domain/membership.ts';
import { deliverAll } from '../email/deliver.ts';
import type { Mail } from '../email/mailer.ts';
import { httpFunction } from '../http/http-function.ts';

/**
 * Every answer takes at least this long, which is more than a sign-up normally needs. Otherwise a
 * faster answer would show that an email is already known.
 * A random part on top hides the few milliseconds of difference that are left.
 */
export const joinMinimumMs = 1500;
const randomPart = 0.15;

/**
 * The whole sign-up must finish within this time: reads, writes, retries and the email. After it,
 * every sign-up gets the same 503. What was saved by then stays, and signing up again is safe.
 */
const joinBudgetMs = 8000;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Failures wait as well. */
async function noSoonerThan(ms: number, work: Promise<void>) {
  const [result] = await Promise.allSettled([work, pause(ms)]);
  if (result.status === 'rejected') throw result.reason;
}

/** Timers can fire a little before their time on the `performance.now()` clock. */
const timerSlackMs = 10;

/** Fails when the time is up, even if the work ignores its deadline and never ends. */
async function withinDeadline({ deadline }: Store, work: Promise<void>) {
  let timer: NodeJS.Timeout | undefined;
  const timeUp = new Promise<never>((_resolve, reject) => {
    // The timer itself decides. Asking the clock again could still find a moment left, and the
    // answer would then be 202 for something that was never saved.
    timer = setTimeout(
      () => reject(new ApiFailure('SERVICE_UNAVAILABLE')),
      deadline - performance.now(),
    );
  });
  try {
    await Promise.race([work, timeUp]);
  } finally {
    clearTimeout(timer);
  }
  // An email that the deadline stopped is only logged, so its sign-up seems to end normally.
  if (performance.now() >= deadline - timerSlackMs) throw new ApiFailure('SERVICE_UNAVAILABLE');
}

export const joinFunction = (
  originSecret: string,
  table: Table,
  mail: Mail,
  minimumMs = joinMinimumMs,
) =>
  httpFunction(originSecret, table, {
    async joinMember({ body, store: { deadline } }) {
      const store: Store = {
        ...table,
        deadline: Math.min(deadline, performance.now() + joinBudgetMs),
      };
      const signUp = async () => {
        // Only a program fills the hidden field. It gets the usual answer and nothing is saved.
        if (body.website?.trim()) return;
        const notice = await join(store, body);
        if (notice) await deliverAll(table, mail, [notice], store.deadline);
      };
      await noSoonerThan(
        minimumMs * (1 + Math.random() * randomPart),
        withinDeadline(store, signUp()),
      );
      return { message: pages.join.success.text };
    },
  });
