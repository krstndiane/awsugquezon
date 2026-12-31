/**
 * Made-up requests and responses for development and tests. Nobody here is real.
 * Import from `@cloud-quezon/contract/mocks`, never from code that ships to the browser.
 */
import {
  memberCsvColumns,
  type CancelSeatResponse,
  type ConfirmResponse,
  type ErrorCode,
  type ErrorResponse,
  type Event,
  type EventRegistrationsResponse,
  type FieldErrorCode,
  type JoinRequest,
  type JoinResponse,
  type ListEventsResponse,
  type ListMembersResponse,
  type Member,
  type Registrant,
  type Seat,
  type SeatResponse,
} from './schemas.ts';
import type { RouteName } from './routes.ts';
import { errorStatus } from './values.ts';

export interface MockResponse<Body = unknown> {
  status: number;
  contentType: 'application/json' | 'text/csv; charset=utf-8' | null;
  body: Body;
}

const json = <Body>(status: number, body: Body): MockResponse<Body> => ({
  status,
  contentType: 'application/json',
  body,
});

const failure = (
  code: ErrorCode,
  message: string,
  fields: Record<string, FieldErrorCode> = {},
): MockResponse<ErrorResponse> => json(errorStatus[code], { error: { code, message, fields } });

// --- Requests ---

export const mockToken = '0123456789abcdef'.repeat(4);

export const mockJoinRequest: JoinRequest = {
  fullName: 'Liwayway Peñaflor',
  email: 'liwayway.penaflor@example.com',
  occupation: 'student',
  organization: 'Sample State College',
  municipality: 'tayabas_city',
  awsExperience: 'beginner',
  topicInterest: 'Hosting a website, serverless',
  isUnder18: false,
  attendKickoff: true,
  privacyConsent: true,
  emailUpdates: true,
};

// --- Data ---

const kickoff = {
  eventId: 'kickoff-2027',
  slug: 'kickoff-2027',
  title: 'AWS User Group Quezon Kickoff',
  date: '2027-01-22',
  startTime: null,
  venue: null,
};

const openEvent: Event = { ...kickoff, status: 'OPEN', limit: 120, placesLeft: 37 };
const fullEvent: Event = { ...openEvent, placesLeft: 0 };

const seat = <Status extends Seat['status']>(status: Status) => ({ event: { ...kickoff }, status });

const members: Member[] = [
  {
    memberId: '3f0c8a52-6b1e-4d7a-9c35-1a2b3c4d5e01',
    status: 'PENDING',
    fullName: 'Bayani Halimbawa',
    email: 'bayani.halimbawa@example.com',
    occupation: 'professional',
    organization: 'Sample Coconut Cooperative',
    municipality: 'sariaya',
    awsExperience: 'none',
    topicInterest: null,
    isUnder18: false,
    attendKickoff: false,
    emailUpdates: false,
    privacyNoticeVersion: 'mock-notice-version',
    privacyConsentAt: '2027-01-10T06:12:45.000Z',
    createdAt: '2027-01-10T06:12:45.000Z',
    confirmedAt: null,
  },
  {
    memberId: '3f0c8a52-6b1e-4d7a-9c35-1a2b3c4d5e02',
    status: 'CONFIRMED',
    fullName: 'Liwayway Peñaflor',
    email: 'liwayway.penaflor@example.com',
    occupation: 'student',
    organization: 'Sample State College',
    municipality: 'tayabas_city',
    awsExperience: 'beginner',
    topicInterest: 'Hosting a website, serverless',
    isUnder18: false,
    attendKickoff: true,
    emailUpdates: true,
    privacyNoticeVersion: 'mock-notice-version',
    privacyConsentAt: '2027-01-09T02:30:00.000Z',
    createdAt: '2027-01-09T02:30:00.000Z',
    confirmedAt: '2027-01-09T02:41:18.000Z',
  },
  {
    memberId: '3f0c8a52-6b1e-4d7a-9c35-1a2b3c4d5e03',
    status: 'CONFIRMED',
    fullName: 'Isko Kathang-Isip',
    email: 'isko.kathangisip@example.com',
    occupation: 'educator',
    organization: 'Example National High School',
    municipality: 'outside_quezon',
    awsExperience: 'certified',
    topicInterest: '=Security',
    isUnder18: false,
    attendKickoff: true,
    emailUpdates: false,
    privacyNoticeVersion: 'mock-notice-version',
    privacyConsentAt: '2027-01-08T11:05:09.000Z',
    createdAt: '2027-01-08T11:05:09.000Z',
    confirmedAt: '2027-01-08T23:50:31.000Z',
  },
];

const registrants: Registrant[] = members.flatMap(
  ({ memberId, fullName, email, attendKickoff, confirmedAt }) =>
    attendKickoff && confirmedAt ? [{ memberId, fullName, email, registeredAt: confirmedAt }] : [],
);

const waitingRegistrant: Registrant = {
  memberId: '3f0c8a52-6b1e-4d7a-9c35-1a2b3c4d5e04',
  fullName: 'Tala Di-Totoo',
  email: 'tala.ditotoo@example.com',
  registeredAt: '2027-01-12T04:00:00.000Z',
};

const csvCell = (value: string | boolean | null) => {
  const text = String(value ?? '');
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

const csv = [memberCsvColumns, ...members.map((m) => memberCsvColumns.map((c) => csvCell(m[c])))]
  .map((row) => `${row.join(',')}\r\n`)
  .join('');

// --- Responses ---

const linkExpired = failure('TOKEN_EXPIRED', 'This link has expired.');
const linkInvalid = failure('TOKEN_INVALID', "This link doesn't work.");
const invalidRequest = (fields: Record<string, FieldErrorCode>) =>
  failure('VALIDATION_FAILED', 'Please check the marked fields and try again.', fields);

const adminErrors = {
  /** The exact body API Gateway sends for a missing, wrong or expired sign-in token. */
  signedOut: json(401, { message: 'Unauthorized' }),
  forbidden: failure('FORBIDDEN', 'Your account is not allowed to do this.'),
};

/** Responses any route can return. */
export const mockCommonErrors = {
  forbidden: failure('FORBIDDEN', 'This request is not allowed.'),
  /** The exact body API Gateway sends when requests are throttled. */
  rateLimited: json(429, { message: 'Too Many Requests' }),
  serverError: failure('INTERNAL_ERROR', 'Something went wrong on our side.'),
  unavailable: json(503, { message: 'Service Unavailable' }),
};

/** Mock responses by route name, then by situation. */
export const mockResponses = {
  joinMember: {
    accepted: json<JoinResponse>(202, {
      message: 'Check your email. We sent a link to finish joining.',
    }),
    validationError: invalidRequest({
      fullName: 'tooShort',
      email: 'invalid',
      municipality: 'required',
      privacyConsent: 'required',
    }),
  },
  confirmMember: {
    confirmed: json<ConfirmResponse>(200, {
      memberStatus: 'CONFIRMED',
      alreadyConfirmed: false,
      seat: null,
    }),
    seatReserved: json<ConfirmResponse>(200, {
      memberStatus: 'CONFIRMED',
      alreadyConfirmed: false,
      seat: seat('RESERVED'),
    }),
    waitingList: json<ConfirmResponse>(200, {
      memberStatus: 'CONFIRMED',
      alreadyConfirmed: false,
      seat: seat('WAITING'),
    }),
    alreadyConfirmed: json<ConfirmResponse>(200, {
      memberStatus: 'CONFIRMED',
      alreadyConfirmed: true,
      seat: seat('RESERVED'),
    }),
    linkExpired,
    linkInvalid,
  },
  listEvents: {
    open: json<ListEventsResponse>(200, { events: [openEvent] }),
    full: json<ListEventsResponse>(200, { events: [fullEvent] }),
    closed: json<ListEventsResponse>(200, { events: [{ ...openEvent, status: 'CLOSED' }] }),
    detailsDecided: json<ListEventsResponse>(200, {
      events: [{ ...openEvent, startTime: '13:00', venue: 'Sample Hall' }],
    }),
    empty: json<ListEventsResponse>(200, { events: [] }),
  },
  viewSeat: {
    reserved: json<SeatResponse>(200, { seat: seat('RESERVED') }),
    waitingList: json<SeatResponse>(200, { seat: seat('WAITING') }),
    cancelled: json<SeatResponse>(200, { seat: seat('CANCELLED') }),
    linkExpired,
    linkInvalid,
  },
  cancelSeat: {
    cancelled: json<CancelSeatResponse>(200, { seat: seat('CANCELLED') }),
    linkExpired,
    linkInvalid,
  },
  listMembers: {
    firstPage: json<ListMembersResponse>(200, {
      members: members.slice(0, 2),
      nextCursor: 'bW9jay1wYWdlLTI',
      confirmedTotal: 2,
    }),
    lastPage: json<ListMembersResponse>(200, {
      members: members.slice(2),
      nextCursor: null,
      confirmedTotal: 2,
    }),
    empty: json<ListMembersResponse>(200, { members: [], nextCursor: null, confirmedTotal: 0 }),
    validationError: invalidRequest({ from: 'invalid' }),
    ...adminErrors,
  },
  exportMembers: {
    file: {
      status: 200,
      contentType: 'text/csv; charset=utf-8',
      body: `\uFEFF${csv}`,
    } satisfies MockResponse<string>,
    validationError: invalidRequest({ from: 'invalid' }),
    ...adminErrors,
  },
  listEventRegistrations: {
    open: json<EventRegistrationsResponse>(200, {
      event: { ...openEvent, placesLeft: 118, placesTaken: 2 },
      reserved: registrants.toReversed(),
      waiting: [],
    }),
    /** A small limit keeps the lists and the counts consistent. */
    waitingList: json<EventRegistrationsResponse>(200, {
      event: { ...fullEvent, limit: 2, placesTaken: 2 },
      reserved: registrants.toReversed(),
      waiting: [waitingRegistrant],
    }),
    empty: json<EventRegistrationsResponse>(200, {
      event: { ...openEvent, placesLeft: 120, placesTaken: 0 },
      reserved: [],
      waiting: [],
    }),
    validationError: invalidRequest({ id: 'invalid' }),
    notFound: failure('NOT_FOUND', "We couldn't find that event."),
    ...adminErrors,
  },
  deleteMember: {
    deleted: { status: 204, contentType: null, body: null } satisfies MockResponse<null>,
    validationError: invalidRequest({ id: 'invalid' }),
    ...adminErrors,
  },
} satisfies Record<RouteName, Record<string, MockResponse>>;
