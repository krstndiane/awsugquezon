import type { Table } from '../data/store.ts';
import { exportMembers } from '../domain/directory.ts';
import { httpFunction } from '../http/http-function.ts';

export const adminExportFunction = (originSecret: string, table: Table) =>
  httpFunction(originSecret, table, {
    exportMembers: ({ query, userId, store }) => exportMembers(store, query, userId),
  });
