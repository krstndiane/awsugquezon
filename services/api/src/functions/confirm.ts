import type { Table } from '../data/store.ts';
import { confirm } from '../domain/membership.ts';
import { deliverAll } from '../email/deliver.ts';
import type { Mail } from '../email/mailer.ts';
import { httpFunction } from '../http/http-function.ts';

export const confirmFunction = (originSecret: string, table: Table, mail: Mail) =>
  httpFunction(originSecret, table, {
    async confirmMember({ body, store }) {
      const { alreadyConfirmed, seat, notices } = await confirm(store, body.token);
      await deliverAll(table, mail, notices);
      return { memberStatus: 'CONFIRMED', alreadyConfirmed, seat };
    },
  });
