import type { Store } from '../data/store.ts';
import { confirm } from '../domain/membership.ts';
import { sendNotices, type Mail } from '../email/mailer.ts';
import { httpFunction } from '../http/http-function.ts';

export const confirmFunction = (originSecret: string, store: Store, mail: Mail) =>
  httpFunction(originSecret, {
    async confirmMember({ body }) {
      const { alreadyConfirmed, seat, notices } = await confirm(store, body.token);
      await sendNotices(mail, notices);
      return { memberStatus: 'CONFIRMED', alreadyConfirmed, seat };
    },
  });
