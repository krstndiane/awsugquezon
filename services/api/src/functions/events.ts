import type { Table } from '../data/store.ts';
import { listEvents } from '../domain/events.ts';
import { httpFunction } from '../http/http-function.ts';

export const eventsFunction = (originSecret: string, table: Table) =>
  httpFunction(originSecret, table, {
    async listEvents({ store }) {
      return { events: await listEvents(store) };
    },
  });
