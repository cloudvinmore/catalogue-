// Cookie signing helpers for the visit cookie (no Next.js imports, so `local:smoke` can build the cookie the app expects).
// Server only in practice: signing needs VISIT_COOKIE_SECRET, which never reaches a browser bundle.
import { createHmac, timingSafeEqual } from 'node:crypto';

/** The key used before VISIT_COOKIE_SECRET existed: still accepted for ONE release so nobody is thrown out by the upgrade. */
const legacyKey = () => (process.env.SUPABASE_SERVICE_ROLE_KEY ? `indfurn-visit:${process.env.SUPABASE_SERVICE_ROLE_KEY}` : null);

function signingKey(): string {
  const own = process.env.VISIT_COOKIE_SECRET ?? '';
  if (own.length >= 32) return own;
  if (process.env.NODE_ENV === 'production') throw new Error('VISIT_COOKIE_SECRET must be set to at least 32 characters');
  const legacy = legacyKey();
  if (!legacy) throw new Error('VISIT_COOKIE_SECRET is not set');
  return legacy; // development only
}
const hmac = (key: string, body: string) => createHmac('sha256', key).update(body).digest('base64url');
/** The one signature used by the visit cookie. */
export const sign = (body: string) => hmac(signingKey(), body);

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Whether `mac` signs `body`, with the current secret or (this release only) the previous derived key. */
export function verifies(body: string, mac: string): boolean {
  const legacy = legacyKey();
  const current = safeEqual(mac, sign(body));
  const previous = legacy !== null && safeEqual(mac, hmac(legacy, body));
  return current || previous;
}
