import type { Table } from '../data/store.ts';
import { cancelSeat, promoteWaiting, viewSeat } from '../domain/seats.ts';
import { deliverAll } from '../email/deliver.ts';
import type { Mail } from '../email/mailer.ts';
import { httpFunction } from '../http/http-function.ts';

export const seatFunction = (originSecret: string, table: Table, mail: Mail) =>
  httpFunction(originSecret, table, {
    async viewSeat({ body, store }) {
      return { seat: await viewSeat(store, body.token) };
    },
    async cancelSeat({ body, store }) {
      const { seat, notice } = await cancelSeat(store, body.token);
      // The seat goes to the next person before any email is sent, which can be slow.
      const { notices } = await promoteWaiting(store, seat.event.eventId);
      await deliverAll(table, mail, notice ? [notice, ...notices] : notices);
      return { seat };
    },
  });
