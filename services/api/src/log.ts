/**
 * One JSON line per problem. Pass codes only: never names, emails, tokens, form contents or
 * error messages, which can quote any of them.
 */
export function logProblem(code: string, details: Record<string, string | number> = {}) {
  console.error(JSON.stringify({ level: 'ERROR', code, ...details }));
}

export function logInfo(code: string, details: Record<string, string | number> = {}) {
  console.log(JSON.stringify({ level: 'INFO', code, ...details }));
}

/** The kind of error, which is safe to log. */
export const errorName = (error: unknown) => (error instanceof Error ? error.name : 'Unknown');
