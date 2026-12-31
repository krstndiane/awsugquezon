import type { IncomingMessage, ServerResponse } from 'node:http';
import { routes } from '@cloud-quezon/contract';
import { mockResponses, mockCommonErrors, type MockResponse } from '@cloud-quezon/contract/mocks';

// Select a contract scenario with the mock cookie, e.g. mock=waitingList.
export function respond(req: IncomingMessage, res: ServerResponse, next: () => void) {
  const url = new URL(req.url || '/', 'http://localhost');
  if (url.pathname === '/__local/token') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ accessToken: 'mock' }));
  }
  const scenario = req.headers.cookie?.match(/(?:^|; *)mock=(\w+)/)?.[1] ?? '';
  for (const [key, route] of Object.entries(routes)) {
    if (
      req.method !== route.method ||
      !new RegExp('^' + route.path.replace('{id}', '[^/]+') + '$').test(url.pathname)
    )
      continue;
    const options: Record<string, MockResponse> = mockResponses[key as keyof typeof routes];
    const fixtures: Record<string, MockResponse> = { ...options, ...mockCommonErrors };
    const reply = Object.hasOwn(fixtures, scenario)
      ? fixtures[scenario]!
      : key === 'listMembers' && url.searchParams.has('cursor')
        ? mockResponses.listMembers.lastPage
        : Object.values(options)[0]!;
    res.statusCode = reply.status;
    if (reply.contentType) res.setHeader('Content-Type', reply.contentType);
    return res.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body));
  }
  return next();
}
