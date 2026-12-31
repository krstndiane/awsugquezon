import { mockJoinRequest } from '@cloud-quezon/contract/mocks';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useApi } from './api.ts';

let failing = false;
const api = useApi({
  wrapMailer: (mailer) => ({
    async send(message) {
      if (failing) throw new Error(`Cannot send to ${message.to}: ${message.text}`);
      await mailer.send(message);
    },
  }),
});

const lines: unknown[][] = [];
beforeEach(() => {
  failing = false;
  lines.length = 0;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void lines.push(args));
  }
});
afterEach(() => void vi.restoreAllMocks());

const logged = () => JSON.stringify(lines);

test('a failed email does not undo the change, and is logged without personal data', async () => {
  await api.join();
  const token = await api.token(mockJoinRequest.email, 'confirmMembership');
  failing = true;
  const response = await api.confirm(token);
  expect([response.status, response.body.seat?.status]).toEqual([200, 'RESERVED']);
  expect((await api.join({ email: 'other@example.com' })).status).toBe(202);
  expect(lines.filter((line) => String(line[0]).includes('EMAIL_SEND_FAILED'))).toHaveLength(2);
  expect(logged()).not.toMatch(/@|Peñaflor|[0-9a-f]{32}/);
});

test('unexpected errors answer 500 and log no names, emails, tokens or form contents', async () => {
  await api.join();
  const token = await api.token(mockJoinRequest.email, 'confirmMembership');
  const send = vi
    .spyOn(api.table.db, 'send')
    .mockRejectedValue(new Error(`Bad item ${mockJoinRequest.email} ${token}`));
  for (const response of [await api.join(), await api.confirm<unknown>(token)]) {
    expect(response.status).toBe(500);
    expect(response.text).not.toContain('Bad item');
  }
  send.mockRejectedValue(Object.assign(new Error('slow down'), { name: 'ThrottlingException' }));
  expect((await api.join()).status).toBe(503);
  send.mockRestore();
  expect(logged()).toContain('INTERNAL_ERROR');
  expect(logged()).not.toMatch(/@|Peñaflor|[0-9a-f]{32}/);
});
