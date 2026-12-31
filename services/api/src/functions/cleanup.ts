import { within, type Table } from '../data/store.ts';
import { allEvents } from '../domain/events.ts';
import { deleteUnconfirmed } from '../domain/membership.ts';
import { findEmailsDue, promoteWaiting, retryEmailDue } from '../domain/seats.ts';
import { deliverAll } from '../email/deliver.ts';
import type { Mail } from '../email/mailer.ts';
import { errorCode, logInfo, logProblem } from '../log.ts';

/** Leaves room to finish an email within the 5 minutes that the function has. */
const cleanupMs = 4 * 60 * 1000;

/** Runs on a schedule. It also finishes what a request could not: promotions and ticket emails. */
export const cleanupFunction = (table: Table, mail: Mail) => async () => {
  const store = within(table, cleanupMs);
  const done = { deleted: 0, promoted: 0, emailsResent: 0 };
  let failed = false;
  /** One failing part must not keep the others from running. */
  const part = async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      failed = true;
      logProblem('CLEANUP_PART_FAILED', { error: errorCode(error) });
    }
  };

  await part(async () => {
    done.deleted = await deleteUnconfirmed(store);
  });
  await part(async () => {
    for (const event of await allEvents(store)) {
      await part(async () => {
        const { notices, complete } = await promoteWaiting(store, event.eventId);
        done.promoted += notices.length;
        await deliverAll(table, mail, notices);
        if (!complete) failed = true;
      });
      await part(async () => {
        for (const memberId of await findEmailsDue(store, event)) {
          await part(async () => {
            const notice = await retryEmailDue(store, event, memberId);
            if (notice) done.emailsResent += await deliverAll(table, mail, [notice]);
          });
        }
      });
    }
  });
  logInfo('CLEANUP_DONE', done);
  // A new error, so that nothing from the original reaches the log. The next run tries again.
  if (failed) throw new Error('CLEANUP_FAILED');
};
