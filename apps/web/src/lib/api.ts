import { errors } from '@cloud-quezon/content';
import type { ApiError } from '@cloud-quezon/contract';

export const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
export class Failure extends Error {
  detail: ApiError;
  constructor(detail: ApiError) {
    super(detail.code);
    this.detail = detail;
  }
}
export function message(error: unknown, fallback: string) {
  if (error instanceof Failure) {
    switch (error.detail.code) {
      case 'RATE_LIMITED':
        return errors.rateLimited;
      case 'FORBIDDEN':
        return errors.forbidden;
      case 'VALIDATION_FAILED':
        return errors.validation;
    }
  }
  return error instanceof TypeError ? errors.network : fallback;
}
export async function request(url: string, options: RequestInit = {}) {
  const response = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
    ...options,
  });
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined);
    const { toApiError, errorResponseSchema } = await import('@cloud-quezon/contract');
    const blocked = response.status === 403 && !errorResponseSchema.safeParse(body).success;
    throw new Failure(toApiError(blocked ? 429 : response.status, body));
  }
  return response;
}
export async function post<T>(url: string, body: unknown): Promise<T> {
  const response = await request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return (await response.json()) as T;
}
