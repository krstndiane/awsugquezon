import { apiOrigin, mailDir } from './env.ts';

/** The API the helpers talk to. Only a test that starts a server of its own changes it. */
export const target = { apiOrigin, mailDir };
