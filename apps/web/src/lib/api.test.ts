import { afterEach, expect, test, vi } from 'vitest';
import { mockResponses } from '@cloud-quezon/contract/mocks';
import { request } from './api';
afterEach(() => vi.unstubAllGlobals());
test.each([
  [403, '<html>blocked</html>', 'RATE_LIMITED'],
  [403, '{}', 'RATE_LIMITED'],
  [403, JSON.stringify(mockResponses.listMembers.forbidden.body), 'FORBIDDEN'],
  [429, '{"message":"Too Many Requests"}', 'RATE_LIMITED'],
  [401, '{"message":"Unauthorized"}', 'UNAUTHENTICATED'],
] as const)('maps HTTP %i with %s', async (status, body, code) => {
  vi.stubGlobal('fetch', () => new Response(body, { status }));
  await expect(request('/api/events')).rejects.toMatchObject({ detail: { code } });
});
