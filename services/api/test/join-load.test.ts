import { expect, test } from 'vitest';
import { useApi } from './api.ts';

const api = useApi();

test('200 simultaneous sign-ups are all saved, with one link each', async () => {
  const emails = Array.from({ length: 200 }, (_, i) => `person${i}@example.com`);
  const answers = await Promise.all(emails.map((email) => api.join({ email })));
  expect(answers.filter(({ status }) => status !== 202)).toEqual([]);
  expect(await api.items('MEMBER#')).toHaveLength(200);
  expect(await api.items('EMAIL#')).toHaveLength(200);
  expect(await api.items('TOKEN#')).toHaveLength(200);
  const messages = await api.emails({ template: 'confirmMembership' });
  expect(messages.map(({ to }) => to).sort()).toEqual(emails.sort());
}, 120_000);
