import { within, type Table } from '../data/store.ts';
import { clearEmailDue } from '../domain/seats.ts';
import { errorCode, logProblem } from '../log.ts';
import { composeEmail, type Notice } from './compose.ts';
import type { Mail } from './mailer.ts';

/** Its own short time, because the emails go out after the request's deadline for changes. */
const clearingMs = 1000;

async function deliver(table: Table, mail: Mail, notice: Notice): Promise<boolean> {
  try {
    await mail.mailer.send(composeEmail(notice, mail));
  } catch (error) {
    // The alarm counts this exact word (docs/INTERFACES.md). A function that stops halfway logs
    // nothing here; `cleanup` counts those emails when it sends them.
    logProblem('EMAIL_SEND_FAILED', { template: notice.template, error: errorCode(error) });
    return false;
  }
  if ('due' in notice) {
    try {
      const store = within(table, clearingMs);
      await clearEmailDue(store, notice.event.eventId, notice.member.memberId, notice.due);
    } catch (error) {
      // The person may get this email a second time.
      logProblem('EMAIL_STILL_MARKED_DUE', { error: errorCode(error) });
    }
  }
  return true;
}

/** The changes are already saved, so a failed email is logged and never thrown. */
export async function deliverAll(table: Table, mail: Mail, notices: Notice[]): Promise<number> {
  const sent = await Promise.all(notices.map((notice) => deliver(table, mail, notice)));
  return sent.filter(Boolean).length;
}
