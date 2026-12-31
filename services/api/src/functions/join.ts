import { pages } from '@cloud-quezon/content/pages';
import type { Table } from '../data/store.ts';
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

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Failures wait as well. */
async function noSoonerThan(ms: number, work: Promise<void>) {
  const [result] = await Promise.allSettled([work, pause(ms)]);
  if (result.status === 'rejected') throw result.reason;
}

export const joinFunction = (
  originSecret: string,
  table: Table,
  mail: Mail,
  minimumMs = joinMinimumMs,
) =>
  httpFunction(originSecret, table, {
    async joinMember({ body, store }) {
      const signUp = async () => {
        // Only a program fills the hidden field. It gets the usual answer and nothing is saved.
        if (body.website?.trim()) return;
        const notice = await join(store, body);
        if (notice) await deliverAll(table, mail, [notice]);
      };
      await noSoonerThan(minimumMs * (1 + Math.random() * randomPart), signUp());
      return { message: pages.join.success.text };
    },
  });
