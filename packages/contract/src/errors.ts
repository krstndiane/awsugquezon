import type * as z from 'zod';
import { errorResponseSchema, type ApiError, type ErrorCode } from './schemas.ts';
import type { FieldErrorCode } from './schemas.ts';
import { errorStatus, fieldErrorCodes } from './values.ts';

const isFieldErrorCode = (value: string): value is FieldErrorCode =>
  (fieldErrorCodes as readonly string[]).includes(value);

/** Turns a failed schema check into `fields`: the first problem of each field. */
export function toFieldErrors(error: z.ZodError): Record<string, FieldErrorCode> {
  const fields = new Map<string, FieldErrorCode>();
  for (const issue of error.issues) {
    const name = issue.path[0];
    if (name === undefined || fields.has(String(name))) continue;
    fields.set(String(name), isFieldErrorCode(issue.message) ? issue.message : 'invalid');
  }
  return Object.fromEntries(fields);
}

/**
 * Reads any failed response as one `ApiError`. API Gateway and the firewall answer some requests
 * before our code runs, with their own body, so the shape alone cannot be relied on.
 * Pass `undefined` as the body when it is not JSON.
 */
export function toApiError(status: number, body: unknown): ApiError {
  const parsed = errorResponseSchema.safeParse(body);
  if (parsed.success) return parsed.data.error;
  const codes = Object.keys(errorStatus) as ErrorCode[];
  const code =
    codes.find((candidate) => errorStatus[candidate] === status) ??
    (status >= 400 && status < 500 ? 'VALIDATION_FAILED' : 'INTERNAL_ERROR');
  return { code, message: `Request failed with status ${status}.`, fields: {} };
}
