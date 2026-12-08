// Present (mirror) mode: the parts the middleware, server and browser all read. No secrets and no Node imports.

export const PRESENT_COOKIE = 'indfurn_present';
export type PresentPrices = 'mrp' | 'none';
export const PRESENT_MAX_AGE_S = 12 * 60 * 60;

/**
 * `present:<mrp|none>:<expiry>.<signature>`. Colons keep it unlike the visit cookie, so neither can ever pass as the other.
 */
export const PRESENT_VALUE_RE = /^present:(mrp|none):(\d+)\.([\w-]+)$/;

/** The screens a presented tablet may open. Everything else (orders, customers, admin, account, quotes) is closed. */
export function presentAllows(pathname: string): boolean {
  if (['/', '/catalogue', '/kiosk', '/login', '/owner/login', '/auth/device-check', '/change-password', '/api/search'].includes(pathname)) return true;
  return ['/products/', '/p/', '/api/auth/', '/api/webauthn/'].some((p) => pathname.startsWith(p));
}
