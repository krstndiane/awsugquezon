import type { Store } from '../data/store.ts';
import { listEvents } from '../domain/events.ts';
import { httpFunction } from '../http/http-function.ts';

export const eventsFunction = (originSecret: string, store: Store) =>
  httpFunction(originSecret, {
    async listEvents() {
      return { events: await listEvents(store) };
    },
  });
