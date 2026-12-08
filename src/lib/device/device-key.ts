// The device cookie (migration 029). "Device" = one browser profile on one phone or tablet, named by a server-minted secret.
// No Next.js imports. Server only in practice (node:crypto); the cookie is HttpOnly and only its SHA-256 is stored.
import { createHash, randomBytes } from 'node:crypto';

export const DEVICE_COOKIE = 'indfurn_device_key';

/** 400 days: the longest Chrome keeps a cookie. It is re-issued on every sign-in and never cleared on sign-out or lock. */
const MAX_AGE_S = 400 * 24 * 60 * 60;

export const mintDeviceKey = () => randomBytes(32).toString('base64url');
export const hashDeviceKey = (key: string) => createHash('sha256').update(key).digest('hex');

/** The cookie value when it looks like a key we minted, else null. */
export const parseDeviceKey = (value: string | null | undefined): string | null => (value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null);

/**
 * Lax, not Strict: with Strict the cookie is not sent when a QR sticker is opened from the phone camera or a WhatsApp link,
 * and every such scan would look like a new device.
 */
export const deviceCookieOptions = (secure: boolean) => ({ httpOnly: true, sameSite: 'lax' as const, path: '/', maxAge: MAX_AGE_S, secure });

/** `session_id` claim of a Supabase access token. Unverified: use it only with a token Supabase has just issued or verified. */
export function sessionIdOf(accessToken: string | null | undefined): string | null {
  try {
    const id: unknown = JSON.parse(Buffer.from(accessToken?.split('.')[1] ?? '', 'base64url').toString('utf8')).session_id;
    return typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : null;
  } catch {
    return null;
  }
}
