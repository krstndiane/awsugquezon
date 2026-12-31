import {
  getMember,
  getRegistration,
  limits,
  within,
  type Store,
  type Table,
} from '../data/store.ts';
import { clearEmailDue } from '../domain/seats.ts';
import { errorCode, logProblem } from '../log.ts';
import { composeEmail, type Notice } from './compose.ts';
import type { Mail } from './mailer.ts';

/** Their own short times, because the emails go out after the request's deadline for changes. */
const checkingMs = 2000;
const clearingMs = 1000;

/**
 * Whether the email still says the truth. Between saving a change and sending its email, the person
 * can be deleted, can cancel, or can get a newer email. Once SES has an email, nothing can stop it.
 */
async function isStillTrue(store: Store, notice: Notice): Promise<boolean> {
  const { memberId } = notice.member;
  if (!('event' in notice)) {
    const member = await getMember(store, memberId);
    return notice.template === 'confirmMembership'
      ? member?.status === 'PENDING' && member.confirmTokenHash === notice.member.confirmTokenHash
      : member?.status === 'CONFIRMED';
  }
  const [member, registration] = await Promise.all([
    getMember(store, memberId),
    getRegistration(store, notice.event.eventId, memberId),
  ]);
  if (member?.status !== 'CONFIRMED' || !registration) return false;
  if (notice.template === 'seatCancelled') return registration.status === 'CANCELLED';
  const { emailDue, status } = registration;
  return (
    status === (notice.template === 'waitingList' ? 'WAITING' : 'RESERVED') &&
    emailDue?.template === notice.due.template &&
    emailDue.since === notice.due.since &&
    emailDue.attempts === notice.due.attempts
  );
}

async function deliver(
  table: Table,
  mail: Mail,
  notice: Notice,
  deadline: number,
): Promise<boolean> {
  try {
    const checking = within(table, checkingMs);
    const store = { ...checking, deadline: Math.min(checking.deadline, deadline) };
    if (!(await isStillTrue(store, notice))) return false;
    const signal = deadline === Infinity ? undefined : limits({ ...table, deadline }).abortSignal;
    if (performance.now() >= deadline) throw new DOMException('Too late', 'AbortError');
    await mail.mailer.send(composeEmail(notice, mail), signal);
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

/**
 * Checks each email once more and sends it. The changes are already saved, so a failed email is
 * logged and never thrown. Nothing is sent after `deadline`, if there is one.
 */
export async function deliverAll(
  table: Table,
  mail: Mail,
  notices: Notice[],
  deadline = Infinity,
): Promise<number> {
  const sent = await Promise.all(notices.map((notice) => deliver(table, mail, notice, deadline)));
  return sent.filter(Boolean).length;
}
