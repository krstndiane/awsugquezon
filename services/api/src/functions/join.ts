import { pages } from '@cloud-quezon/content/pages';
import type { Store } from '../data/store.ts';
import { join } from '../domain/membership.ts';
import { sendNotices, type Mail } from '../email/mailer.ts';
import { httpFunction } from '../http/http-function.ts';

export const joinFunction = (originSecret: string, store: Store, mail: Mail) =>
  httpFunction(originSecret, {
    async joinMember({ body }) {
      // Only a program fills the hidden field. It gets the usual answer and nothing is saved.
      if (!body.website?.trim()) await sendNotices(mail, [await join(store, body)]);
      return { message: pages.join.success.text };
    },
  });
