import { readFileSync } from 'node:fs';
import { Validator } from '@seriousme/openapi-schema-validator';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { fullFormats } from 'ajv-formats/dist/formats.js';
import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import type * as z from 'zod';
import { buildOpenApi } from '../scripts/openapi.ts';
import { commonErrors, errorStatus, routes, type Route, type RouteName } from './index.ts';
import * as s from './schemas.ts';
import {
  mockCommonErrors,
  mockJoinRequest,
  mockResponses,
  mockToken,
  type MockResponse,
} from './mocks.ts';

interface Operation {
  operationId: string;
  security?: unknown;
  description: string;
  parameters?: { name: string; in: string; required: boolean; schema: object }[];
  requestBody?: { content: Record<string, { schema: { $ref: string } }> };
  responses: Record<string, { content?: Record<string, { schema: object }> }>;
}
interface Document {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, object> };
}

const document = parse(
  readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8'),
) as Document;

const createAjv = (coerceTypes: boolean) =>
  new Ajv2020({ strict: false, coerceTypes, formats: fullFormats });
const ajv = createAjv(false);
ajv.addSchema(document, 'api');

/** Checks a value against a schema in openapi.yaml, found by its place in the document. */
const yamlAccepts = (value: unknown, ...place: string[]) => {
  const pointer = place.map((part) =>
    encodeURIComponent(part.replaceAll('~', '~0').replaceAll('/', '~1')),
  );
  const reference = `api#/${pointer.join('/')}`;
  // getSchema compiles once and then answers from its cache.
  const validate = ajv.getSchema(reference);
  if (!validate) throw new Error(`Nothing at ${reference} in openapi.yaml`);
  return validate(value) as boolean;
};

const routeEntries = Object.entries(routes) as [RouteName, Route][];
const operationOf = (route: Route) => document.paths[route.path]?.[route.method.toLowerCase()];

describe('openapi.yaml', () => {
  test('is up to date with the schemas; if this fails, run `pnpm generate`', () => {
    expect(document).toEqual(JSON.parse(JSON.stringify(buildOpenApi())));
  });

  test('is a valid OpenAPI 3.1 document', async () => {
    const result = await new Validator().validate({ ...structuredClone(document) });
    expect(result.errors ?? []).toEqual([]);
    expect(result.valid).toBe(true);
  });

  test('has exactly the requests in section 5 of the brief, with their access and status', () => {
    const actual = Object.entries(document.paths).flatMap(([path, methods]) =>
      Object.entries(methods).map(([method, operation]) => {
        const success = Object.keys(operation.responses).find((status) => status.startsWith('2'));
        const groups = /Allowed groups: (.*)\.$/.exec(operation.description)?.[1];
        const access = operation.security
          ? groups
          : operation.requestBody?.content['application/json']?.schema.$ref.endsWith(
                '/TokenRequest',
              )
            ? 'token'
            : 'public';
        return `${method.toUpperCase()} ${path} | ${access} | ${success}`;
      }),
    );
    expect(actual.sort()).toEqual(
      [
        'POST /api/members | public | 202',
        'POST /api/members/confirm | token | 200',
        'GET /api/events | public | 200',
        'POST /api/registrations/view | token | 200',
        'POST /api/registrations/cancel | token | 200',
        'GET /api/admin/members | lead, technical, organizer | 200',
        'GET /api/admin/members/export | lead, technical | 200',
        'GET /api/admin/events/{id}/registrations | lead, technical, organizer | 200',
        'DELETE /api/admin/members/{id} | lead, technical | 204',
      ].sort(),
    );
  });
});

// Take valid values, break them in many small ways, and require the same verdict from both sides.
const replacements = [
  ...[null, true, false, 0, -1, 1.5, 121, '', 'x', 'none', 'RESERVED', 'CANCELLED', 'CONFIRMED'],
  ...['a'.repeat(100), 'a'.repeat(101), 'b'.repeat(121), 'c'.repeat(201), 'd'.repeat(255)],
  ...['2027-02-30', '2027-01-22', '24:00', '13:00', '2027-01-22T05:00:00Z', '2027-01-22T05:00:00'],
  ...['a@b', 'a@example.com', 'ABCDEF', 'not_a_slug', [], {}, [null]],
];

function* variants(value: unknown): Generator<unknown> {
  yield value;
  yield* replacements;
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries())
      for (const variant of variants(item)) yield value.with(index, variant);
  } else if (typeof value === 'object' && value !== null) {
    yield { ...value, unexpected: 'extra' };
    for (const [key, item] of Object.entries(value)) {
      yield Object.fromEntries(Object.entries(value).filter(([other]) => other !== key));
      for (const variant of variants(item)) yield { ...value, [key]: variant };
    }
  }
}

function compare(
  values: Iterable<unknown>,
  schema: z.ZodType,
  accepts: (value: unknown) => boolean,
) {
  const verdicts = { accepted: 0, rejected: 0 };
  const disagreements: string[] = [];
  for (const value of values) {
    const zod = schema.safeParse(value).success;
    verdicts[zod ? 'accepted' : 'rejected'] += 1;
    if (zod !== accepts(value))
      disagreements.push(`Zod ${zod ? 'accepts' : 'rejects'} ${JSON.stringify(value)}`);
  }
  expect(disagreements).toEqual([]);
  expect(verdicts.accepted).toBeGreaterThan(0);
  expect(verdicts.rejected).toBeGreaterThan(0);
}

describe('Zod and openapi.yaml accept and reject the same values', () => {
  const samples: Record<string, [z.ZodType, ...unknown[]]> = {
    JoinRequest: [s.joinRequestSchema, { ...mockJoinRequest, website: '' }],
    TokenRequest: [s.tokenRequestSchema, { token: mockToken }],
    JoinResponse: [s.joinResponseSchema, mockResponses.joinMember.accepted.body],
    ConfirmResponse: [
      s.confirmResponseSchema,
      mockResponses.confirmMember.confirmed.body,
      mockResponses.confirmMember.waitingList.body,
    ],
    Event: [s.eventSchema, mockResponses.listEvents.detailsDecided.body.events[0]],
    ListEventsResponse: [
      s.listEventsResponseSchema,
      mockResponses.listEvents.open.body,
      mockResponses.listEvents.empty.body,
    ],
    Seat: [s.seatSchema, mockResponses.viewSeat.reserved.body.seat],
    SeatResponse: [s.seatResponseSchema, mockResponses.viewSeat.reserved.body],
    CancelSeatResponse: [s.cancelSeatResponseSchema, mockResponses.cancelSeat.cancelled.body],
    Member: [s.memberSchema, ...mockResponses.listMembers.firstPage.body.members],
    ListMembersResponse: [
      s.listMembersResponseSchema,
      mockResponses.listMembers.firstPage.body,
      mockResponses.listMembers.empty.body,
    ],
    Registrant: [
      s.registrantSchema,
      mockResponses.listEventRegistrations.waitingList.body.waiting[0],
    ],
    EventRegistrationsResponse: [
      s.eventRegistrationsResponseSchema,
      mockResponses.listEventRegistrations.waitingList.body,
    ],
    ErrorResponse: [s.errorResponseSchema, mockResponses.joinMember.validationError.body],
    GatewayError: [s.gatewayErrorSchema, mockCommonErrors.rateLimited.body],
  };

  test('every schema in openapi.yaml is compared', () => {
    expect(Object.keys(samples).sort()).toEqual(Object.keys(document.components.schemas).sort());
  });

  test.each(Object.entries(samples))('%s', (name, [schema, ...valid]) => {
    for (const value of valid) expect(schema.safeParse(value).success).toBe(true);
    compare(
      valid.flatMap((value) => [...variants(value)]),
      schema,
      (value) => yamlAccepts(value, 'components', 'schemas', name),
    );
  });

  // Query and path values always arrive as text.
  const parameterSamples: Partial<Record<RouteName, Record<string, string>>> = {
    listMembers: {
      status: 'CONFIRMED',
      from: '2027-01-01',
      to: '2027-01-31',
      limit: '25',
      cursor: 'abc',
    },
    exportMembers: { status: 'PENDING', from: '2027-01-01', to: '2027-01-31' },
    listEventRegistrations: { id: 'kickoff-2027' },
    deleteMember: { id: '3f0c8a52-6b1e-4d7a-9c35-1a2b3c4d5e01' },
  };

  test('every route with parameters is compared', () => {
    const documented = routeEntries.filter(([, route]) => operationOf(route)?.parameters);
    expect(documented.map(([name]) => name).sort()).toEqual(Object.keys(parameterSamples).sort());
  });

  test.each(Object.entries(parameterSamples) as [RouteName, Record<string, string>][])(
    'parameters of %s',
    (name, sample) => {
      const route: Route = routes[name];
      const schema = route.params ?? route.query;
      const parameters = operationOf(route)?.parameters ?? [];
      if (!schema) throw new Error(`${name} has no parameter schema`);
      expect(parameters.map((parameter) => parameter.name)).toEqual(Object.keys(sample));
      const validate = createAjv(true).compile({
        type: 'object',
        properties: Object.fromEntries(parameters.map((p) => [p.name, p.schema])),
        required: parameters.filter((p) => p.required).map((p) => p.name),
      });
      const values = [
        ...variants(sample),
        ...['0', '1', '100', '101', '1.5', 'x'].map((limit) => ({ ...sample, limit })),
      ]
        .filter((value) => typeof value === 'object' && value !== null && !Array.isArray(value))
        .filter((value) => Object.values(value as object).every((v) => typeof v === 'string'));
      compare(values, schema, (value) => validate(structuredClone(value)));
    },
  );
});

describe('mock responses', () => {
  const cases = routeEntries.flatMap(([name, route]) =>
    Object.entries<MockResponse>(mockResponses[name]).map(
      ([situation, mock]) => [name, situation, route, mock] as const,
    ),
  );

  const matchesDocument = (route: Route, mock: MockResponse) => {
    const responses = operationOf(route)?.responses;
    const documented = responses?.[mock.status];
    expect(documented).toBeDefined();
    const type = mock.contentType?.split(';')[0];
    if (type === undefined) {
      expect(documented?.content).toBeUndefined();
      expect(mock.body).toBeNull();
      return;
    }
    const place = ['paths', route.path, route.method.toLowerCase(), 'responses'];
    expect(yamlAccepts(mock.body, ...place, String(mock.status), 'content', type, 'schema')).toBe(
      true,
    );
  };

  test.each(cases)('%s: %s matches openapi.yaml', (_name, _situation, route, mock) => {
    matchesDocument(route, mock);
    const error = s.errorResponseSchema.safeParse(mock.body);
    if (error.success) {
      const { code } = error.data.error;
      expect([...route.errors, ...commonErrors]).toContain(code);
      expect(errorStatus[code]).toBe(mock.status);
    }
  });

  test.each(Object.entries(mockCommonErrors))('common error %s fits every route', (_name, mock) => {
    for (const [, route] of routeEntries) matchesDocument(route, mock);
  });

  test.each(routeEntries)('%s has a mock for every documented status', (name, route) => {
    const mocked = [
      ...Object.values<MockResponse>(mockResponses[name]),
      ...Object.values(mockCommonErrors),
    ].map((mock) => String(mock.status));
    const documented = Object.keys(operationOf(route)?.responses ?? {});
    expect([...new Set(mocked)].sort()).toEqual(documented.sort());
  });
});
