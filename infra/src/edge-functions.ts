import type { Stage } from './config.ts';

/** Runs in CloudFront Functions. Maps page addresses to the files Astro builds. */
export const viewerRequestCode = `function handler(event) {
  var request = event.request;
  var uri = request.uri;
  if (uri.endsWith('/')) {
    request.uri = uri + 'index.html';
  } else if (!uri.slice(uri.lastIndexOf('/') + 1).includes('.')) {
    request.uri = uri + '/index.html';
  }
  return request;
}
`;

export function contentSecurityPolicy(signInOrigin: string): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    "img-src 'self'",
    `connect-src 'self' ${signInOrigin}`,
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
}

/**
 * The Free plan has no custom response header policies, so a function adds these. The AWS managed
 * policy adds HSTS, nosniff, X-Frame-Options and Referrer-Policy. CloudFront does not run this
 * function for errors, so the 404 page has only the managed headers.
 */
export function viewerResponseCode(stage: Stage): string {
  const headers: Record<string, string> = {
    'content-security-policy': contentSecurityPolicy(stage.signInOrigin),
    'permissions-policy': 'camera=(), geolocation=(), microphone=()',
    ...(stage.isProduction ? {} : { 'x-robots-tag': 'noindex' }),
  };
  const lines = Object.entries(headers).map(
    ([name, value]) => `  headers[${JSON.stringify(name)}] = { value: ${JSON.stringify(value)} };`,
  );
  return `function handler(event) {
  var headers = event.response.headers;
${lines.join('\n')}
  return event.response;
}
`;
}
