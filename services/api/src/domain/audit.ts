import { randomUUID } from 'node:crypto';
import type { Store } from '../data/store.ts';

export interface AuditEntry {
  /** The organizer's Cognito user id, `system:cleanup` or the name of a script. */
  who: string;
  action: 'EXPORT_MEMBERS' | 'DELETE_MEMBER' | 'DELETE_UNCONFIRMED_MEMBER' | 'RESTORE_MEMBER';
  /** A member id, or `members` for an export. Never a name or an email. */
  target: string;
  details?: Record<string, string | number | undefined>;
}

export function auditPut(store: Store, entry: AuditEntry) {
  const time = store.now().toISOString();
  return {
    TableName: store.table,
    Item: { PK: `AUDIT#${time.slice(0, 7)}`, SK: `${time}#${randomUUID()}`, time, ...entry },
  };
}
