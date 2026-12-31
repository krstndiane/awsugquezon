import type { EventRegistrationsResponse } from '@cloud-quezon/contract';
import { expect, test } from 'vitest';
import { cancelSeat, promoteWaiting } from '../src/domain/seats.ts';
import { useApi } from './api.ts';

const api = useApi();

/** Runs `change` once: just before, or just after, the first index query is answered. */
function duringTheFirstQuery(when: 'before' | 'after', change: () => Promise<unknown>) {
  let done = false;
  return api.intercept(async ({ input }, run) => {
    if (done || input['IndexName'] !== 'GSI1') return run();
    done = true;
    if (when === 'before') await change();
    const result = await run();
    if (when === 'after') await change();
    return result;
  });
}

test.each(['before', 'after'] as const)(
  'a member who confirms %s a query is listed and exported once',
  async (when) => {
    const lead = await api.signIn('lead');
    for (const url of ['/api/admin/members', '/api/admin/members/export']) {
      await api.reset();
      await api.join({ email: 'tala@example.com' });
      const token = await api.token('tala@example.com', 'confirmMembership');
      const restore = duringTheFirstQuery(when, () => api.confirm(token));
      const { text } = await api.call('GET', url, undefined, lead);
      restore();
      expect(text.split('tala@example.com')).toHaveLength(2);
    }
  },
);

test.each(['before', 'after'] as const)(
  'a person promoted %s the query is on exactly one list',
  async (when) => {
    await api.reset({ limit: 1 });
    const seated = await api.addMember('seated');
    await api.addMember('waiting');
    const organizer = await api.signIn('organizer');
    const restore = duringTheFirstQuery(when, async () => {
      await cancelSeat(api.store, seated.seatToken);
      await promoteWaiting(api.store, 'kickoff-2027');
    });
    const { status, body } = await api.call<EventRegistrationsResponse>(
      'GET',
      '/api/admin/events/kickoff-2027/registrations',
      undefined,
      organizer,
    );
    restore();
    expect(status).toBe(200);
    const people = [...body.reserved, ...body.waiting].map(({ email }) => email);
    expect(people.filter((email) => email === 'waiting@example.com')).toHaveLength(1);
    expect(new Set(people).size).toBe(people.length);
  },
);
