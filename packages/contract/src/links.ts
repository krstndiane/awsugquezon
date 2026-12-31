import { tokenSchema } from './schemas.ts';

/** Pages opened from an email. */
export type TokenPage = '/confirm' | '/seat';

/** The token follows `#`, so browsers never send it to a server and it stays out of access logs. */
export function buildTokenLink(siteOrigin: string, page: TokenPage, token: string): string {
  return new URL(`${page}#token=${token}`, siteOrigin).href;
}

/** Reads the token from `location.hash`. Null means the link is incomplete or damaged. */
export function readTokenFromHash(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('token');
  return tokenSchema.safeParse(token).success ? token : null;
}

/** The form of an email address used for comparison and for the email lock. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
