import type { Store } from '../data/store.ts';
import { kickoffEventId } from '../domain/events.ts';
import { deleteMember } from '../domain/membership.ts';
import { promoteWaiting } from '../domain/seats.ts';
import { sendNotices, type Mail } from '../email/mailer.ts';
import { httpFunction } from '../http/http-function.ts';

export const adminDeleteFunction = (originSecret: string, store: Store, mail: Mail) =>
  httpFunction(originSecret, {
    async deleteMember({ params, userId }) {
      await deleteMember(store, params.id, userId);
      await sendNotices(mail, await promoteWaiting(store, kickoffEventId));
    },
  });
