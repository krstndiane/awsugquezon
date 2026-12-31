import type * as z from 'zod';
import * as s from './schemas.ts';
import type { ErrorCode, Role } from './schemas.ts';

export interface Route {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  /** `public`, an emailed `token` in the body, or the Cognito groups that may call it. */
  access: 'public' | 'token' | readonly Role[];
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodObject;
  /** `response` is a schema for JSON, `csv` for the export, or null for no body. */
  success: { status: 200 | 202 | 204; response: z.ZodType | 'csv' | null };
  /** Errors particular to this route. Every route can also return `commonErrors`. */
  errors: readonly ErrorCode[];
}

/** FORBIDDEN covers requests that did not come through CloudFront. */
export const commonErrors = [
  'FORBIDDEN',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'SERVICE_UNAVAILABLE',
] as const satisfies readonly ErrorCode[];

const anyOrganizer = ['lead', 'technical', 'organizer'] as const;
const leadOrTechnical = ['lead', 'technical'] as const;
const tokenErrors = ['VALIDATION_FAILED', 'TOKEN_INVALID', 'TOKEN_EXPIRED'] as const;

export const routes = {
  joinMember: {
    method: 'POST',
    path: '/api/members',
    access: 'public',
    body: s.joinRequestSchema,
    success: { status: 202, response: s.joinResponseSchema },
    errors: ['VALIDATION_FAILED'],
  },
  confirmMember: {
    method: 'POST',
    path: '/api/members/confirm',
    access: 'token',
    body: s.tokenRequestSchema,
    success: { status: 200, response: s.confirmResponseSchema },
    errors: tokenErrors,
  },
  listEvents: {
    method: 'GET',
    path: '/api/events',
    access: 'public',
    success: { status: 200, response: s.listEventsResponseSchema },
    errors: [],
  },
  viewSeat: {
    method: 'POST',
    path: '/api/registrations/view',
    access: 'token',
    body: s.tokenRequestSchema,
    success: { status: 200, response: s.seatResponseSchema },
    errors: tokenErrors,
  },
  cancelSeat: {
    method: 'POST',
    path: '/api/registrations/cancel',
    access: 'token',
    body: s.tokenRequestSchema,
    success: { status: 200, response: s.cancelSeatResponseSchema },
    errors: tokenErrors,
  },
  listMembers: {
    method: 'GET',
    path: '/api/admin/members',
    access: anyOrganizer,
    query: s.listMembersQuerySchema,
    success: { status: 200, response: s.listMembersResponseSchema },
    errors: ['VALIDATION_FAILED', 'UNAUTHENTICATED'],
  },
  exportMembers: {
    method: 'GET',
    path: '/api/admin/members/export',
    access: leadOrTechnical,
    query: s.memberFiltersSchema,
    success: { status: 200, response: 'csv' },
    errors: ['VALIDATION_FAILED', 'UNAUTHENTICATED'],
  },
  listEventRegistrations: {
    method: 'GET',
    path: '/api/admin/events/{id}/registrations',
    access: anyOrganizer,
    params: s.eventParamsSchema,
    success: { status: 200, response: s.eventRegistrationsResponseSchema },
    errors: ['VALIDATION_FAILED', 'UNAUTHENTICATED', 'NOT_FOUND'],
  },
  deleteMember: {
    method: 'DELETE',
    path: '/api/admin/members/{id}',
    access: leadOrTechnical,
    params: s.memberParamsSchema,
    success: { status: 204, response: null },
    errors: ['VALIDATION_FAILED', 'UNAUTHENTICATED'],
  },
} as const satisfies Record<string, Route>;

export type RouteName = keyof typeof routes;
