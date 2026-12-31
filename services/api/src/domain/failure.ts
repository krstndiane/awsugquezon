import type { ErrorCode, FieldErrorCode } from '@cloud-quezon/contract';

/** A failure the caller is told about. Anything else becomes INTERNAL_ERROR. */
export class ApiFailure extends Error {
  readonly code: ErrorCode;
  readonly fields: Record<string, FieldErrorCode>;

  constructor(code: ErrorCode, fields: Record<string, FieldErrorCode> = {}) {
    super(code);
    this.name = 'ApiFailure';
    this.code = code;
    this.fields = fields;
  }
}
