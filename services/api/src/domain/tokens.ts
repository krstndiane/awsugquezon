import { randomBytes } from 'node:crypto';
import { sha256, tokenKey } from '../data/keys.ts';
import { getItem, type Change, type Store } from '../data/store.ts';
import { ApiFailure } from './failure.ts';

interface TokenItem {
  purpose: 'CONFIRM' | 'SEAT';
  memberId: string;
  /** Seat tokens only. */
  eventId?: string;
  /** Epoch seconds. Also the table's TTL attribute. */
  expiresAt: number;
}

export interface NewToken {
  /** Goes into the emailed link and nowhere else. */
  token: string;
  hash: string;
  put: Change;
}

/** 256 random bits. Only the hash is stored. */
export function createToken(
  store: Store,
  details: Omit<TokenItem, 'expiresAt'>,
  expires: Date,
): NewToken {
  const token = randomBytes(32).toString('hex');
  const hash = sha256(token);
  const item = { ...tokenKey(hash), ...details, expiresAt: Math.floor(expires.getTime() / 1000) };
  return { token, hash, put: { Put: { TableName: store.table, Item: item } } };
}

/** DynamoDB removes expired items late, so the expiry is checked here. */
export async function readToken(store: Store, token: string, purpose: TokenItem['purpose']) {
  const hash = sha256(token);
  const item = await getItem<TokenItem>(store, tokenKey(hash));
  if (item?.purpose !== purpose) throw new ApiFailure('TOKEN_INVALID');
  if (store.now().getTime() >= item.expiresAt * 1000) throw new ApiFailure('TOKEN_EXPIRED');
  return { ...item, hash };
}
