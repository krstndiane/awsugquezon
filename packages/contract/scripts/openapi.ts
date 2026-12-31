/** Builds the OpenAPI document from the Zod schemas and the route table. */
import * as z from 'zod';
import * as s from '../src/schemas.ts';
import { commonErrors, routes, type Route, type RouteName } from '../src/routes.ts';
import { errorStatus } from '../src/values.ts';

const components = {
  JoinRequest: s.joinRequestSchema,
  JoinResponse: s.joinResponseSchema,
  TokenRequest: s.tokenRequestSchema,
  ConfirmResponse: s.confirmResponseSchema,
  Event: s.eventSchema,
  ListEventsResponse: s.listEventsResponseSchema,
  Seat: s.seatSchema,
  SeatResponse: s.seatResponseSchema,
  CancelSeatResponse: s.cancelSeatResponseSchema,
  Member: s.memberSchema,
  ListMembersResponse: s.listMembersResponseSchema,
  Registrant: s.registrantSchema,
  EventRegistrationsResponse: s.eventRegistrationsResponseSchema,
  ErrorResponse: s.errorResponseSchema,
  GatewayError: s.gatewayErrorSchema,
};

const text: Record<RouteName, { summary: string; description: string; success: string }> = {
  joinMember: {
    summary: 'Submit the membership form',
    description:
      'Valid input always gets the same 202 answer, whether or not the email is known and whether or not the hidden `website` field is filled. Text is trimmed before its length is checked. The server records the privacy notice version and time.',
    success: 'Accepted. The next step arrives by email.',
  },
  confirmMember: {
    summary: 'Confirm a membership',
    description:
      'Confirms the member and assigns a kickoff seat or a waiting-list place if one was requested. Safe to repeat: until the link expires, a repeat returns the current state with `alreadyConfirmed` true.',
    success: 'The member is confirmed.',
  },
  listEvents: {
    summary: 'List events and places left',
    description: 'All published events, earliest first.',
    success: 'The events.',
  },
  viewSeat: {
    summary: 'See a seat',
    description: 'Changes nothing. Uses the token from the ticket email.',
    success: 'The current seat status.',
  },
  cancelSeat: {
    summary: 'Cancel a seat or leave the waiting list',
    description:
      'Uses the same token as viewing. Frees the seat and promotes the first person waiting. Safe to repeat: a cancelled seat stays cancelled.',
    success: 'The seat is cancelled.',
  },
  listMembers: {
    summary: 'List members',
    description:
      'Newest sign-up first. Names and emails are never accepted as filters, because query strings appear in logs.',
    success: 'One page of members.',
  },
  exportMembers: {
    summary: 'Download members as CSV',
    description:
      'All members that match the filters. UTF-8 with a byte order mark, CRLF line ends, and a header row with the field names of `Member` in order. Empty cells mean null. Cells that start with `=`, `+`, `-` or `@` get a leading apostrophe. Each export is recorded in the audit log.',
    success: 'The CSV file, sent as an attachment.',
  },
  listEventRegistrations: {
    summary: 'List reserved and waiting people for an event',
    description: 'Not paged. Cancelled registrations are left out.',
    success: 'Both lists, earliest first.',
  },
  deleteMember: {
    summary: 'Delete a member',
    description:
      'Deletes the member, email lock and tokens, and frees any seat, which promotes the first person waiting. Safe to repeat: a member who no longer exists also gets 204. Each deletion is recorded in the audit log.',
    success: 'The member does not exist any more.',
  },
};

type Json = Record<string, unknown>;

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

function schemaName(schema: z.ZodType): string {
  const found = Object.entries(components).find(([, candidate]) => candidate === schema);
  if (!found) throw new Error('Add this schema to `components` in scripts/openapi.ts');
  return found[0];
}

function componentSchemas(): Json {
  const registry = z.registry<{ id: string }>();
  for (const [id, schema] of Object.entries(components)) registry.add(schema, { id });
  const { schemas } = z.toJSONSchema(registry, {
    io: 'input',
    uri: (id) => `#/components/schemas/${id}`,
  });
  for (const schema of Object.values(schemas)) {
    delete schema.$id;
    delete schema.$schema;
  }
  return schemas;
}

function parameters(schema: z.ZodObject | undefined, place: 'path' | 'query'): Json[] {
  if (!schema) return [];
  const { properties = {}, required = [] } = z.toJSONSchema(schema, { io: 'input' });
  return Object.entries(properties).map(([name, property]) => ({
    name,
    in: place,
    required: required.includes(name),
    schema: property,
  }));
}

function errorResponses(route: Route): Json {
  const byStatus = new Map<number, string[]>();
  for (const code of [...route.errors, ...commonErrors]) {
    const status = errorStatus[code];
    byStatus.set(status, [...(byStatus.get(status) ?? []), code]);
  }
  return Object.fromEntries(
    [...byStatus].map(([status, codes]) => [
      String(status),
      {
        description: codes.join(' or '),
        content: {
          'application/json': {
            // API Gateway can answer with these statuses before our code runs.
            schema: [401, 403, 429, 500, 503].includes(status)
              ? { anyOf: [ref('ErrorResponse'), ref('GatewayError')] }
              : ref('ErrorResponse'),
          },
        },
      },
    ]),
  );
}

function successContent({ response }: Route['success']): Json {
  if (response === null) return {};
  if (response === 'csv') return { content: { 'text/csv': { schema: { type: 'string' } } } };
  return { content: { 'application/json': { schema: ref(schemaName(response)) } } };
}

function operation(name: RouteName): Json {
  const route: Route = routes[name];
  const { summary, description, success } = text[name];
  const groups = typeof route.access === 'string' ? null : route.access;
  const allParameters = [...parameters(route.params, 'path'), ...parameters(route.query, 'query')];
  return {
    operationId: name,
    summary,
    description: groups ? `${description} Allowed groups: ${groups.join(', ')}.` : description,
    ...(groups && { security: [{ organizer: [] }] }),
    ...(allParameters.length > 0 && { parameters: allParameters }),
    ...(route.body && {
      requestBody: {
        required: true,
        content: { 'application/json': { schema: ref(schemaName(route.body)) } },
      },
    }),
    responses: {
      [route.success.status]: { description: success, ...successContent(route.success) },
      ...errorResponses(route),
    },
  };
}

export function buildOpenApi(): Json {
  const paths: Record<string, Json> = {};
  for (const name of Object.keys(routes) as RouteName[]) {
    const { path, method } = routes[name];
    paths[path] = { ...paths[path], [method.toLowerCase()]: operation(name) };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'AWS User Group Quezon API',
      version: '1.0.0',
      description:
        'Release 1. Generated from the Zod schemas in packages/contract by `pnpm --filter @cloud-quezon/contract generate`; do not edit by hand. In errors, `fields` maps a field name to `required`, `invalid`, `tooShort` or `tooLong`. On token routes, a missing, damaged or unknown token gives TOKEN_INVALID.',
    },
    servers: [{ url: '/' }],
    paths,
    components: {
      securitySchemes: {
        organizer: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Cognito access token. The API checks the `cognito:groups` claim.',
        },
      },
      schemas: componentSchemas(),
    },
  };
}
