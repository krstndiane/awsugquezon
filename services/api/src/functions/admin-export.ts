import type { Store } from '../data/store.ts';
import { exportMembers } from '../domain/directory.ts';
import { httpFunction } from '../http/http-function.ts';

export const adminExportFunction = (originSecret: string, store: Store) =>
  httpFunction(originSecret, {
    exportMembers: ({ query, userId }) => exportMembers(store, query, userId),
  });
