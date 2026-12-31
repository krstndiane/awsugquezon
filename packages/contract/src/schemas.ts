import * as z from 'zod';
import {
  awsExperienceLevels,
  errorStatus,
  eventStatuses,
  fieldErrorCodes,
  memberStatuses,
  municipalities,
  occupations,
  registrationStatuses,
  type roles,
} from './values.ts';

// Messages in these schemas are field error codes, not text for people. See errors.ts.
const requiredOrInvalid = (issue: { input?: unknown }) =>
  issue.input === undefined || issue.input === null || issue.input === '' ? 'required' : 'invalid';

/** One line of text: composed letters (so "ñ" is one character) and single spaces, trimmed. */
const line = () =>
  z.string({ error: requiredOrInvalid }).overwrite((value) =>
    value
      .normalize('NFC')
      .replace(/[\s\p{Cc}]+/gu, ' ')
      .trim(),
  );

const choice = <const T extends readonly [string, ...string[]]>(values: T) =>
  z.enum(values, { error: requiredOrInvalid });

/** Age in whole years, as a number. */
const age = () =>
  z.int({ error: requiredOrInvalid }).min(1, { error: 'invalid' }).max(120, { error: 'invalid' });

const yesOrNo = () => z.boolean({ error: requiredOrInvalid });

const timestamp = z.iso.datetime({ error: 'invalid' });
const date = z.iso.date({ error: 'invalid' });

export const memberIdSchema = z.uuid({ error: 'invalid' });
export const eventIdSchema = z
  .string({ error: requiredOrInvalid })
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { error: 'invalid' })
  .max(64, { error: 'tooLong' });

/** Lower-case hex, 128 to 512 bits. Hex survives link detection in plain-text email. */
export const tokenSchema = z
  .string({ error: requiredOrInvalid })
  .regex(/^[0-9a-f]{32,128}$/, { error: 'invalid' });

// --- Requests ---

export const joinRequestSchema = z.object({
  fullName: line()
    .min(1, { error: 'required' })
    .min(2, { error: 'tooShort' })
    .max(100, { error: 'tooLong' }),
  /** Trimmed, with the person's own capital letters. Compare with `normalizeEmail`. */
  email: z
    .string({ error: requiredOrInvalid })
    .trim()
    .min(1, { error: 'required' })
    .max(254, { error: 'invalid' })
    .check(z.email({ error: 'invalid' })),
  occupation: choice(occupations),
  organization: line().min(1, { error: 'required' }).max(120, { error: 'tooLong' }),
  municipality: choice(municipalities),
  awsExperience: choice(awsExperienceLevels),
  /** An empty string means no answer. */
  topicInterest: line().max(200, { error: 'tooLong' }).optional(),
  age: age(),
  attendKickoff: yesOrNo(),
  privacyConsent: z.literal(true, { error: 'required' }),
  emailUpdates: yesOrNo().default(false),
  /** Hidden spam trap. People leave it empty. If it has text, answer 202 and save nothing. */
  website: z.string({ error: 'invalid' }).optional(),
});

export const tokenRequestSchema = z.object({ token: tokenSchema });

export const memberFiltersSchema = z.object({
  status: choice(memberStatuses).optional(),
  /** First and last sign-up day to include, in Philippine time. */
  from: date.optional(),
  to: date.optional(),
});

export const listMembersQuerySchema = memberFiltersSchema.extend({
  limit: z.coerce
    .number({ error: 'invalid' })
    .int({ error: 'invalid' })
    .min(1, { error: 'invalid' })
    .max(100, { error: 'invalid' })
    .default(50),
  /** `nextCursor` from the previous page, sent with the same filters. */
  cursor: z
    .string({ error: 'invalid' })
    .min(1, { error: 'invalid' })
    .max(2048, { error: 'invalid' })
    .optional(),
});

export const memberParamsSchema = z.object({ id: memberIdSchema });
export const eventParamsSchema = z.object({ id: eventIdSchema });

// --- Responses ---

export const joinResponseSchema = z.object({ message: z.string().min(1) });

const eventDetails = {
  eventId: eventIdSchema,
  /** Used in `/events/{slug}`. */
  slug: eventIdSchema,
  title: z.string().min(1),
  date,
  /** Philippine time, 24-hour `HH:MM`. Null until decided; show TBA. */
  startTime: z
    .string()
    .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
    .nullable(),
  /** Null until decided; show TBA. */
  venue: z.string().min(1).nullable(),
};

export const eventSchema = z.object({
  ...eventDetails,
  status: z.enum(eventStatuses),
  limit: z.int().min(0),
  /** Never below zero. Zero while `OPEN` means new requests join the waiting list. */
  placesLeft: z.int().min(0),
});

export const listEventsResponseSchema = z.object({ events: z.array(eventSchema) });

export const seatSchema = z.object({
  event: z.object(eventDetails),
  status: z.enum(registrationStatuses),
});

export const confirmResponseSchema = z.object({
  memberStatus: z.literal('CONFIRMED'),
  /** True when an earlier request had already confirmed this member. */
  alreadyConfirmed: z.boolean(),
  /** Null when no seat was requested, or the event no longer takes registrations. */
  seat: seatSchema.nullable(),
});

export const seatResponseSchema = z.object({ seat: seatSchema });

export const cancelSeatResponseSchema = z.object({
  seat: seatSchema.extend({ status: z.literal('CANCELLED') }),
});

export const memberSchema = z.object({
  memberId: memberIdSchema,
  status: z.enum(memberStatuses),
  fullName: z.string(),
  email: z.string(),
  occupation: z.enum(occupations),
  organization: z.string(),
  municipality: z.enum(municipalities),
  awsExperience: z.enum(awsExperienceLevels),
  topicInterest: z.string().nullable(),
  /** The age the person gave when signing up. */
  age: z.int().min(1).max(120),
  attendKickoff: z.boolean(),
  emailUpdates: z.boolean(),
  privacyNoticeVersion: z.string().min(1),
  privacyConsentAt: timestamp,
  createdAt: timestamp,
  confirmedAt: timestamp.nullable(),
});

export const listMembersResponseSchema = z.object({
  /** Newest sign-up first. A page can hold fewer than `limit` members, or none, and not be the last. */
  members: z.array(memberSchema),
  /** Null on the last page. */
  nextCursor: z.string().min(1).nullable(),
  /** All confirmed members, whatever the filters. This is the count for the membership target. */
  confirmedTotal: z.int().min(0),
});

/** CSV columns, in order. The header row uses these names. */
export const memberCsvColumns = memberSchema.keyof().options;

export const registrantSchema = z.object({
  memberId: memberIdSchema,
  fullName: z.string(),
  email: z.string(),
  registeredAt: timestamp,
});

export const eventRegistrationsResponseSchema = z.object({
  event: eventSchema.extend({ placesTaken: z.int().min(0) }),
  /** Earliest first. */
  reserved: z.array(registrantSchema),
  /** Earliest first: the first person is the next to be promoted. */
  waiting: z.array(registrantSchema),
});

// --- Errors ---

export type ErrorCode = keyof typeof errorStatus;
const errorCodes = Object.keys(errorStatus) as [ErrorCode, ...ErrorCode[]];

export const errorResponseSchema = z.object({
  error: z.object({
    code: z.enum(errorCodes),
    message: z.string().min(1),
    /** Field name to field error code. Empty unless specific fields are wrong. */
    fields: z.record(z.string(), z.enum(fieldErrorCodes)),
  }),
});

/** Sent by API Gateway itself, before our code runs. Its shape cannot be changed. */
export const gatewayErrorSchema = z.object({ message: z.string() });

// --- Types ---

export type Role = (typeof roles)[number];
export type FieldErrorCode = (typeof fieldErrorCodes)[number];

/** What the browser sends. */
export type JoinRequest = z.input<typeof joinRequestSchema>;
/** What the API works with after validation. */
export type ValidJoinRequest = z.output<typeof joinRequestSchema>;
export type TokenRequest = z.infer<typeof tokenRequestSchema>;
export type MemberFilters = z.infer<typeof memberFiltersSchema>;
export type ListMembersQuery = z.output<typeof listMembersQuerySchema>;
export type MemberParams = z.infer<typeof memberParamsSchema>;
export type EventParams = z.infer<typeof eventParamsSchema>;

export type JoinResponse = z.infer<typeof joinResponseSchema>;
export type Event = z.infer<typeof eventSchema>;
export type ListEventsResponse = z.infer<typeof listEventsResponseSchema>;
export type Seat = z.infer<typeof seatSchema>;
export type ConfirmResponse = z.infer<typeof confirmResponseSchema>;
export type SeatResponse = z.infer<typeof seatResponseSchema>;
export type CancelSeatResponse = z.infer<typeof cancelSeatResponseSchema>;
export type Member = z.infer<typeof memberSchema>;
export type ListMembersResponse = z.infer<typeof listMembersResponseSchema>;
export type Registrant = z.infer<typeof registrantSchema>;
export type EventRegistrationsResponse = z.infer<typeof eventRegistrationsResponseSchema>;
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
export type ApiError = ErrorResponse['error'];
