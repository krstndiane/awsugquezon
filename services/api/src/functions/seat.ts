import type { Store } from '../data/store.ts';
import { cancelSeat, promoteWaiting, viewSeat } from '../domain/seats.ts';
import { sendNotices, type Mail } from '../email/mailer.ts';
import { httpFunction } from '../http/http-function.ts';

export const seatFunction = (originSecret: string, store: Store, mail: Mail) =>
  httpFunction(originSecret, {
    async viewSeat({ body }) {
      return { seat: await viewSeat(store, body.token) };
    },
    async cancelSeat({ body }) {
      const { seat, notice } = await cancelSeat(store, body.token);
      // Sent first: if promoting fails, the person sees an error and presses again, but this email
      // is not repeated.
      if (notice) await sendNotices(mail, [notice]);
      await sendNotices(mail, await promoteWaiting(store, seat.event.eventId));
      return { seat };
    },
  });
