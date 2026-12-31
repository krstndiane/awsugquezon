import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Claims } from '../src/http/access.ts';

const secret = randomBytes(32);
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const sign = (text: string) => createHmac('sha256', secret).update(text).digest();

/** An access token shaped like Cognito's, for a made-up organizer. Valid until this process stops or an hour passes. */
export function createAccessToken(groups: string[]) {
  const id = randomUUID();
  const issuedAt = Math.floor(Date.now() / 1000);
  const text = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
    sub: id,
    username: id,
    token_use: 'access',
    scope: 'openid',
    client_id: 'local',
    ...(groups.length > 0 && { 'cognito:groups': groups }),
    iat: issuedAt,
    exp: issuedAt + 3600,
  })}`;
  return `${text}.${sign(text).toString('base64url')}`;
}

/** Does the work of the API Gateway JWT authorizer. Null means 401. */
export function readAccessToken(authorization: string | undefined): Claims | null {
  const [, header, payload, signature] =
    /^Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)$/i.exec(authorization ?? '') ?? [];
  if (!header || !payload || !signature) return null;
  const given = Buffer.from(signature, 'base64url');
  const expected = sign(`${header}.${payload}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<
    string,
    string | number | string[]
  >;
  if (Number(claims['exp']) * 1000 <= Date.now()) return null;
  // API Gateway passes every claim as text, and a list as "[lead technical]".
  return Object.fromEntries(
    Object.entries(claims).map(([name, value]) => [
      name,
      Array.isArray(value) ? `[${value.join(' ')}]` : String(value),
    ]),
  );
}
