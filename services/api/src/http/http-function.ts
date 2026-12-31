import { errors } from '@cloud-quezon/content';
import {
  errorStatus,
  routes,
  toFieldErrors,
  type ErrorCode,
  type ErrorResponse,
  type Route,
  type RouteName,
} from '@cloud-quezon/contract';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import type * as z from 'zod';
import { isTemporary } from '../data/conflicts.ts';
import { within, type Store, type Table } from '../data/store.ts';
import { ApiFailure } from '../domain/failure.ts';
import { errorCode, logProblem } from '../log.ts';
import { requireOrigin, requireRole, type Claims } from './access.ts';

/** With a JWT authorizer, API Gateway adds the token's claims. Public routes have none. */
export type HttpEvent = Omit<APIGatewayProxyEventV2, 'requestContext'> & {
  requestContext: APIGatewayProxyEventV2['requestContext'] & {
    authorizer?: { jwt?: { claims?: Claims } };
  };
};
export type HttpResult = APIGatewayProxyStructuredResultV2;
export type HttpHandler = (event: HttpEvent) => Promise<HttpResult>;

type Routes = typeof routes;
type Parsed<N extends RouteName, Part extends 'params' | 'query' | 'body'> =
  Routes[N] extends Record<Part, infer S extends z.ZodType> ? z.output<S> : undefined;
type Answer<N extends RouteName> = Routes[N]['success']['response'] extends infer S
  ? S extends z.ZodType
    ? z.input<S>
    : S extends 'csv'
      ? string
      : void
  : never;

export type Endpoints<N extends RouteName> = {
  [K in N]: (input: {
    params: Parsed<K, 'params'>;
    query: Parsed<K, 'query'>;
    body: Parsed<K, 'body'>;
    /** The table, with this request's deadline. */
    store: Store;
    /** The organizer's user id. Empty on routes that need no sign-in. */
    userId: string;
  }) => Promise<Answer<K>>;
};

const messages: Record<ErrorCode, string> = {
  VALIDATION_FAILED: errors.validation,
  TOKEN_INVALID: errors.linkInvalid,
  TOKEN_EXPIRED: errors.linkExpired,
  UNAUTHENTICATED: errors.unauthorized,
  FORBIDDEN: errors.forbidden,
  NOT_FOUND: errors.notFound,
  RATE_LIMITED: errors.rateLimited,
  INTERNAL_ERROR: errors.server,
  SERVICE_UNAVAILABLE: errors.server,
};

const allRoutes: Record<RouteName, Route> = routes;

const commonHeaders = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

const json = (statusCode: number, body: unknown): HttpResult => ({
  statusCode,
  headers: { ...commonHeaders, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

function matchPath(template: string, path: string): Record<string, string> | null {
  const names = template.split('/');
  const parts = path.split('/');
  if (names.length !== parts.length) return null;
  const params: Record<string, string> = {};
  for (const [i, name] of names.entries()) {
    const part = parts[i] ?? '';
    if (name.startsWith('{')) params[name.slice(1, -1)] = part;
    else if (name !== part) return null;
  }
  return params;
}

function readJsonObject(event: HttpEvent): object {
  try {
    const text = event.isBase64Encoded
      ? Buffer.from(event.body ?? '', 'base64').toString()
      : (event.body ?? '');
    const value: unknown = JSON.parse(text);
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value;
  } catch {
    // Not JSON: refused below.
  }
  throw new ApiFailure('VALIDATION_FAILED');
}

function validate(schema: z.ZodType | undefined, value: unknown, access: Route['access']) {
  if (!schema) return undefined;
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  if (access === 'token') throw new ApiFailure('TOKEN_INVALID');
  throw new ApiFailure('VALIDATION_FAILED', toFieldErrors(parsed.error));
}

function toFailure(error: unknown, routeName: string): ApiFailure {
  if (error instanceof ApiFailure) {
    if (error.code === 'SERVICE_UNAVAILABLE') logProblem(error.code, { route: routeName });
    return error;
  }
  const code = isTemporary(error) ? 'SERVICE_UNAVAILABLE' : 'INTERNAL_ERROR';
  logProblem(code, { route: routeName, error: errorCode(error) });
  return new ApiFailure(code);
}

/**
 * One limit for all changes and retries of a request. The other 11 of 29 seconds are for email: 2 to
 * check it, 8 to send it and 1 to note that it was sent.
 */
const requestMs = 18_000;

/**
 * Builds one Lambda function from contract routes. It checks the origin header, the role and the
 * input, in that order, and sends only the fields the contract lists.
 */
export function httpFunction<N extends RouteName>(
  originSecret: string,
  table: Table,
  endpoints: Endpoints<N>,
): HttpHandler {
  const names = Object.keys(endpoints) as N[];
  return async (event) => {
    const store = within(table, requestMs);
    let routeName = 'none';
    try {
      requireOrigin(event.headers['x-origin-verify'], originSecret);

      const { method, path } = event.requestContext.http;
      const match = names
        .map((name) => ({
          name,
          route: allRoutes[name],
          params: matchPath(routes[name].path, path),
        }))
        .find(({ route, params }) => params && route.method === method);
      if (!match) throw new ApiFailure('NOT_FOUND');
      const { name, route, params } = match;
      routeName = name;

      const userId =
        typeof route.access === 'string'
          ? ''
          : requireRole(event.requestContext.authorizer?.jwt?.claims, route.access);
      const input = {
        params: validate(route.params, params, route.access),
        query: validate(route.query, event.queryStringParameters ?? {}, route.access),
        body: route.body && validate(route.body, readJsonObject(event), route.access),
        userId,
        store,
      } as Parameters<Endpoints<N>[N]>[0];
      const answer: unknown = await endpoints[name](input);

      const { status, response } = route.success;
      if (response === null) return { statusCode: status, headers: commonHeaders };
      if (response === 'csv') {
        return {
          statusCode: status,
          headers: {
            ...commonHeaders,
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition': 'attachment; filename="members.csv"',
          },
          body: answer as string,
        };
      }
      return json(status, response.parse(answer));
    } catch (error) {
      const { code, fields } = toFailure(error, routeName);
      const body: ErrorResponse = { error: { code, message: messages[code], fields } };
      return json(errorStatus[code], body);
    }
  };
}
