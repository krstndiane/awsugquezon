import type { Table } from '../data/store.ts';
import { listEventRegistrations, listMembers } from '../domain/directory.ts';
import { httpFunction } from '../http/http-function.ts';

export const adminReadFunction = (originSecret: string, table: Table) =>
  httpFunction(originSecret, table, {
    listMembers: ({ query, store }) => listMembers(store, query),
    listEventRegistrations: ({ params, store }) => listEventRegistrations(store, params.id),
  });
