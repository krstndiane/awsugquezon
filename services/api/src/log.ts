/**
 * One JSON line per event. Pass codes only: never names, emails, tokens, form contents or error
 * messages, which can quote any of them.
 */
export function logProblem(code: string, details: Record<string, string | number> = {}) {
  console.error(JSON.stringify({ level: 'ERROR', code, ...details }));
}

export function logInfo(code: string, details: Record<string, string | number> = {}) {
  console.log(JSON.stringify({ level: 'INFO', code, ...details }));
}

/** Even an error's name can be set to anything, so only names on this list are logged. */
const knownErrors = new Set([
  // JavaScript and Node.js
  'AbortError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TimeoutError',
  'TypeError',
  'ZodError',
  // This service
  'ApiFailure',
  'EventRecordMissing',
  // AWS, for any service
  'AccessDeniedException',
  'CredentialsProviderError',
  'ExpiredTokenException',
  'InternalServerError',
  'ServiceUnavailable',
  'ThrottlingException',
  'UnrecognizedClientException',
  'ValidationException',
  // DynamoDB
  'ConditionalCheckFailedException',
  'ItemCollectionSizeLimitExceededException',
  'ProvisionedThroughputExceededException',
  'RequestLimitExceeded',
  'ResourceNotFoundException',
  'TransactionCanceledException',
  'TransactionConflictException',
  'TransactionInProgressException',
  // SES
  'AccountSuspendedException',
  'BadRequestException',
  'LimitExceededException',
  'MailFromDomainNotVerifiedException',
  'MessageRejected',
  'NotFoundException',
  'SendingPausedException',
  'TooManyRequestsException',
]);

export const errorCode = (error: unknown) =>
  error instanceof Error && knownErrors.has(error.name) ? error.name : 'UnknownError';
