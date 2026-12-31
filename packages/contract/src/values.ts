/** Fixed lists of values used by the form, the API and the stored data. */

export const occupations = ['professional', 'student', 'educator', 'other'] as const;

export const awsExperienceLevels = ['none', 'beginner', 'working', 'certified'] as const;

/** The 39 municipalities and 2 cities of Quezon Province, plus `outside_quezon`. */
export const municipalities = [
  'agdangan',
  'alabat',
  'atimonan',
  'buenavista',
  'burdeos',
  'calauag',
  'candelaria',
  'catanauan',
  'dolores',
  'general_luna',
  'general_nakar',
  'guinayangan',
  'gumaca',
  'infanta',
  'jomalig',
  'lopez',
  'lucban',
  'lucena_city',
  'macalelon',
  'mauban',
  'mulanay',
  'padre_burgos',
  'pagbilao',
  'panukulan',
  'patnanungan',
  'perez',
  'pitogo',
  'plaridel',
  'polillo',
  'quezon',
  'real',
  'sampaloc',
  'san_andres',
  'san_antonio',
  'san_francisco',
  'san_narciso',
  'sariaya',
  'tagkawayan',
  'tayabas_city',
  'tiaong',
  'unisan',
  'outside_quezon',
] as const;

export const memberStatuses = ['PENDING', 'CONFIRMED'] as const;

export const registrationStatuses = ['RESERVED', 'WAITING', 'CANCELLED', 'ATTENDED'] as const;

/** `OPEN` takes registrations (a full event adds people to the waiting list). `CLOSED` does not. */
export const eventStatuses = ['OPEN', 'CLOSED'] as const;

/** Cognito groups. */
export const roles = ['lead', 'technical', 'organizer'] as const;

/** What is wrong with a field. The wording for each code lives in content/. */
export const fieldErrorCodes = ['required', 'invalid', 'tooShort', 'tooLong'] as const;

/** Every error code and the HTTP status it is always sent with. */
export const errorStatus = {
  VALIDATION_FAILED: 400,
  TOKEN_INVALID: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  TOKEN_EXPIRED: 410,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
} as const;
