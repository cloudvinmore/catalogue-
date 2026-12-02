// Customer-view cookie: pure signing helpers (no Next.js imports, so `local:smoke` can build the cookie the app expects).
// Server only in practice: signing needs SUPABASE_SERVICE_ROLE_KEY, which never reaches a browser bundle.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const PRESENT_COOKIE = 'indfurn_present';
export const PRESENT_MAX_AGE_S = 4 * 60 * 60;

const secret = () => {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set');
  return `indfurn-visit:${key}`;
};
/** The one signature used by the visit and customer-view cookies. */
export const sign = (body: string) => createHmac('sha256', secret()).update(body).digest('base64url');

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** `uid.expiry.pinHmac.signature`. The exit PIN is stored only as an HMAC. */
export function encodePresentCookie(uid: string, pin: string, now = Date.now()): string {
  const body = `${uid}.${Math.floor(now / 1000) + PRESENT_MAX_AGE_S}.${sign(`${uid}:${pin}`)}`;
  return `${body}.${sign(`present:${body}`)}`;
}

export function decodePresentCookie(raw: string | undefined, now = Date.now()): { uid: string; pinHmac: string } | null {
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 4) return null;
  const [uid, exp, pinHmac, sig] = parts;
  if (!safeEqual(sig, sign(`present:${uid}.${exp}.${pinHmac}`))) return null;
  if (Number(exp) < Math.floor(now / 1000)) return null;
  return { uid, pinHmac };
}

export function verifyPresentPin(raw: string | undefined, pin: string): boolean {
  const cookie = decodePresentCookie(raw);
  return !!cookie && safeEqual(cookie.pinHmac, sign(`${cookie.uid}:${pin}`));
}
