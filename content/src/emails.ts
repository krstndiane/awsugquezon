import confirmMembership from '../emails/confirm-membership.json' with { type: 'json' };
import seatReserved from '../emails/seat-reserved.json' with { type: 'json' };
import waitingList from '../emails/waiting-list.json' with { type: 'json' };
import seatAvailable from '../emails/seat-available.json' with { type: 'json' };
import seatCancelled from '../emails/seat-cancelled.json' with { type: 'json' };
import alreadyRegistered from '../emails/already-registered.json' with { type: 'json' };

export const emails = {
  confirmMembership,
  seatReserved,
  waitingList,
  seatAvailable,
  seatCancelled,
  alreadyRegistered,
};

export type Emails = typeof emails;
export type EmailName = keyof Emails;
export type Email = Emails[EmailName];
