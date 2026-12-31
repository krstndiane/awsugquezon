import type { Table } from '../data/store.ts';
import { kickoffEventId } from '../domain/events.ts';
import { deleteMember } from '../domain/membership.ts';
import { promoteWaiting } from '../domain/seats.ts';
import { deliverAll } from '../email/deliver.ts';
import type { Mail } from '../email/mailer.ts';
import { httpFunction } from '../http/http-function.ts';

export const adminDeleteFunction = (originSecret: string, table: Table, mail: Mail) =>
  httpFunction(originSecret, table, {
    async deleteMember({ params, userId, store }) {
      await deleteMember(store, params.id, userId);
      const { notices } = await promoteWaiting(store, kickoffEventId);
      await deliverAll(table, mail, notices);
    },
  });
