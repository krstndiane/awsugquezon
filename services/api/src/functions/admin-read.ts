import type { Store } from '../data/store.ts';
import { listEventRegistrations, listMembers } from '../domain/directory.ts';
import { httpFunction } from '../http/http-function.ts';

export const adminReadFunction = (originSecret: string, store: Store) =>
  httpFunction(originSecret, {
    listMembers: ({ query }) => listMembers(store, query),
    listEventRegistrations: ({ params }) => listEventRegistrations(store, params.id),
  });
