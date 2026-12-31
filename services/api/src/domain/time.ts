const dayMs = 24 * 60 * 60 * 1000;

/** Confirmation links and unconfirmed sign-ups both last this long. */
export const pendingMs = 7 * dayMs;

/** The first moment of a `YYYY-MM-DD` day in the Philippines, which has no daylight saving. */
export const startOfDay = (date: string) => new Date(`${date}T00:00:00+08:00`);
export const endOfDay = (date: string) => new Date(startOfDay(date).getTime() + dayMs);
