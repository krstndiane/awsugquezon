import type { Store } from '../data/store.ts';
import { deleteUnconfirmed } from '../domain/membership.ts';
import { logInfo } from '../log.ts';

export const cleanupFunction = (store: Store) => async () => {
  logInfo('CLEANUP_DONE', { deleted: await deleteUnconfirmed(store) });
};
