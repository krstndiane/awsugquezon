import { request } from './api';
const local = import.meta.env.DEV || import.meta.env.LOCAL_LOGIN;
const domain: string = import.meta.env.PUBLIC_COGNITO_DOMAIN || '';
const client_id: string = import.meta.env.PUBLIC_COGNITO_CLIENT_ID || '';
const redirect_uri = new URL('/admin', import.meta.env.PUBLIC_SITE_ORIGIN || location.origin).href;
const key = 'organizer-login';
export const configured = local || Boolean(domain && client_id);
const endpoint = (path: string) =>
  new URL(path, domain.startsWith('https://') ? domain : 'https://' + domain);
function encode(data: Uint8Array) {
  return btoa(String.fromCharCode(...data))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}
export async function signIn() {
  if (local) {
    const groups = [new URLSearchParams(location.search).get('as') ?? 'organizer'];
    const response = await request('/__local/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groups }),
    });
    const { accessToken } = (await response.json()) as { accessToken: string };
    return { accessToken, groups };
  }
  const state = encode(crypto.getRandomValues(new Uint8Array(32)));
  const verifier = encode(crypto.getRandomValues(new Uint8Array(32)));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  sessionStorage.setItem(key, JSON.stringify({ state, verifier }));
  const url = endpoint('/oauth2/authorize');
  url.search = new URLSearchParams({
    client_id,
    redirect_uri,
    response_type: 'code',
    scope: 'openid',
    state,
    code_challenge: encode(new Uint8Array(hash)),
    code_challenge_method: 'S256',
  }).toString();
  location.assign(url);
  return null;
}

export async function exchange(params: URLSearchParams) {
  const saved = sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  const code = params.get('code');
  if (!saved || !code || local) throw new Error();
  const { state, verifier } = JSON.parse(saved) as { state: string; verifier: string };
  if (!state || state !== params.get('state')) throw new Error();
  const response = await request(endpoint('/oauth2/token').href, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id,
      redirect_uri,
      code,
      code_verifier: verifier,
    }),
  });
  const { access_token: accessToken } = (await response.json()) as { access_token: string };
  // Display hints only. API Gateway and the API check authentication and permissions.
  const payload = accessToken.split('.')[1]!;
  const claims = JSON.parse(atob(payload.replaceAll('-', '+').replaceAll('_', '/'))) as {
    'cognito:groups'?: string[];
  };
  return { accessToken, groups: claims['cognito:groups'] ?? [] };
}
export function signOut() {
  sessionStorage.removeItem(key);
  if (local) {
    location.reload();
    return;
  }
  const url = endpoint('/logout');
  url.search = new URLSearchParams({ client_id, logout_uri: redirect_uri }).toString();
  location.replace(url);
}
