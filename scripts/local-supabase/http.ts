import type { IncomingHttpHeaders } from 'node:http';
import { verifyJwt, type Claims } from './config';

export type Req = { method: string; url: URL; headers: IncomingHttpHeaders; body: Buffer };
export type Res = { status: number; headers?: Record<string, string>; body?: string | Buffer };

export class HttpError extends Error {
  constructor(
    public status: number,
    public payload: unknown,
    public headers: Record<string, string> = {},
  ) {
    super(typeof payload === 'object' && payload && 'message' in payload ? String((payload as { message: unknown }).message) : `HTTP ${status}`);
  }
}

export function json(status: number, payload: unknown, headers: Record<string, string> = {}): Res {
  return { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers }, body: JSON.stringify(payload) };
}

export function header(req: Req, name: string): string | undefined {
  const v = req.headers[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
}

export function parseJsonBody<T = unknown>(req: Req): T | undefined {
  if (req.body.length === 0) return undefined;
  try {
    return JSON.parse(req.body.toString('utf8')) as T;
  } catch {
    throw new HttpError(400, { code: 'PGRST102', message: 'Invalid JSON body', details: null, hint: null });
  }
}

export type DbRole = 'anon' | 'authenticated' | 'service_role';
export type Principal = { role: DbRole; claims: Claims; sub: string | null };

/** Resolves the caller from `Authorization: Bearer` (falling back to the `apikey` header). */
export function principalFrom(req: Req, style: 'rest' | 'auth' | 'storage'): Principal {
  const authz = header(req, 'authorization');
  const bearer = authz?.toLowerCase().startsWith('bearer ') ? authz.slice(7).trim() : undefined;
  const token = bearer || header(req, 'apikey') || req.url.searchParams.get('apikey') || undefined;
  if (!token) {
    throw new HttpError(401, { message: 'No API key found in request', hint: 'No `apikey` request header or url param was found.' });
  }
  const v = verifyJwt(token);
  if (!v.ok) {
    const message = v.reason === 'expired' ? 'JWT expired' : v.reason === 'signature' ? 'JWT signature is invalid' : 'JWT is malformed';
    const body =
      style === 'auth'
        ? { code: 401, error_code: 'bad_jwt', msg: message }
        : style === 'storage'
          ? { statusCode: '403', error: 'Unauthorized', message }
          : { code: 'PGRST301', details: null, hint: null, message };
    throw new HttpError(style === 'storage' ? 400 : 401, body, { 'www-authenticate': 'Bearer error="invalid_token"' });
  }
  const role = v.claims.role;
  if (role !== 'anon' && role !== 'authenticated' && role !== 'service_role') {
    throw new HttpError(401, { code: 'PGRST301', details: null, hint: null, message: 'Unsupported role in JWT' });
  }
  const sub = typeof v.claims.sub === 'string' ? v.claims.sub : null;
  if (role === 'authenticated' && !sub) {
    throw new HttpError(401, { code: 'PGRST301', details: null, hint: null, message: 'JWT has no subject' });
  }
  return { role, claims: v.claims, sub };
}
