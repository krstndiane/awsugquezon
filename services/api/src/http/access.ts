import { createHash, timingSafeEqual } from 'node:crypto';
import type { Role } from '@cloud-quezon/contract';
import { ApiFailure } from '../domain/failure.ts';

export type Claims = Record<string, string | number | boolean | string[]>;

/**
 * The groups in a token's claims. API Gateway passes the list as one string, `[lead technical]`.
 * Group names have no spaces, and are compared whole, so `not-lead` never counts as `lead`.
 */
export function readGroups(claim: Claims[string] | undefined): string[] {
  if (Array.isArray(claim)) return claim;
  if (typeof claim !== 'string') return [];
  const list = /^\[(.*)\]$/s.exec(claim)?.[1] ?? claim;
  return list.split(' ').filter(Boolean);
}

/** Returns the organizer's user id for the audit log. API Gateway has already checked the token. */
export function requireRole(claims: Claims | undefined, allowed: readonly Role[]): string {
  const userId = claims?.['sub'];
  if (typeof userId !== 'string' || !userId) throw new ApiFailure('UNAUTHENTICATED');
  const groups = readGroups(claims?.['cognito:groups']);
  if (!allowed.some((role) => groups.includes(role))) throw new ApiFailure('FORBIDDEN');
  return userId;
}

const digest = (text: string) => createHash('sha256').update(text).digest();

/** CloudFront adds this header. Without it, the caller went around the firewall. */
export function requireOrigin(header: string | undefined, secret: string) {
  if (!secret) throw new Error('Missing origin secret');
  if (header === undefined || !timingSafeEqual(digest(header), digest(secret))) {
    throw new ApiFailure('FORBIDDEN');
  }
}
