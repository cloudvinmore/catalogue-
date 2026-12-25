// Present (mirror) mode: the parts the middleware, server and browser all read. No secrets and no Node imports.
import { BRAND_VIEWS, type BrandView } from '@/lib/catalogue-shared';
import { WAKE_PATH } from '@/lib/wake';

export const PRESENT_COOKIE = 'indfurn_present';
export type PresentPrices = 'mrp' | 'none';

/** The signed expiry: after 4 hours the screen stops presenting by SIGNING THE PERSON OUT, never by quietly unlocking. */
export const PRESENT_TTL_S = 4 * 60 * 60;
/**
 * How long the browser keeps the cookie. Longer than the signed expiry on purpose: a cookie the browser drops by itself would
 * unlock the staff app without a password, while one that is kept but past its signed expiry is seen and ends the session.
 */
export const PRESENT_COOKIE_MAX_AGE_S = 30 * 24 * 60 * 60;

/** Where an expired present cookie is ended (a route handler: it must clear cookies and sign out). */
export const PRESENT_EXPIRED_PATH = '/auth/present-expired';

/**
 * `present:<mrp|none>:<brand pool>:<user id>:<expiry>.<signature>`. The colons keep it unlike the visit cookie, so neither can
 * ever pass as the other. The user id ties it to the person who started it; the pool is the ONE catalogue the screen may show.
 */
const PRESENT_VALUE_RE = new RegExp(`^present:(mrp|none):(${BRAND_VIEWS.join('|')}):([0-9a-f-]{36}):(\\d+)\\.([\\w-]+)$`);

export type PresentCookie = { prices: PresentPrices; brand: BrandView; uid: string; /** Unix seconds. */ expiry: number; mac: string };

/** The cookie's parts by shape only (nothing is verified here: the server checks the signature, the middleware may only close doors). */
export function parsePresentCookie(raw: string | undefined | null): PresentCookie | null {
  const m = PRESENT_VALUE_RE.exec(raw ?? '');
  return m ? { prices: m[1] as PresentPrices, brand: m[2] as BrandView, uid: m[3], expiry: Number(m[4]), mac: m[5] } : null;
}

/** The text that is signed. */
export const presentBody = (c: Omit<PresentCookie, 'mac'>) => `present:${c.prices}:${c.brand}:${c.uid}:${c.expiry}`;

/** What a verified cookie means for this request. `expired` still locks the screen; the shell then ends the session. */
export type PresentState = { prices: PresentPrices; brand: BrandView; /** Unix seconds. */ expiresAt: number; expired: boolean };

/** What the confirm shows: the catalogue exactly as the screen will lock to it (one brand shows only that brand). */
export const PRESENT_POOL_LABEL: Record<BrandView, string> = {
  WESTLA: 'VESLA only',
  WONDERWOOD: 'Wonderwud only',
  BOTH: 'All brands',
  GENERAL: 'General only',
  PROMO: 'Promotions only',
};

/** The landing route of a presented screen: `/promotions` when presenting Promotions, `/catalogue` otherwise. */
export const presentHomePath = (brand: BrandView): '/promotions' | '/catalogue' => (brand === 'PROMO' ? '/promotions' : '/catalogue');

/**
 * The only screens a presented tablet may open: the active collection's catalogue (`/catalogue` or `/promotions`),
 * product pages (including a scanned sticker), the search behind the top bar and the page that ends an expired presentation.
 * Everything else (Home, customers, orders, admin, account, scan, kiosk, complaints, pickup) closes.
 */
export function presentAllows(pathname: string, brand?: BrandView): boolean {
  if (pathname === '/api/search' || pathname === WAKE_PATH || pathname === PRESENT_EXPIRED_PATH) return true;
  if (pathname === '/promotions') return !brand || brand === 'PROMO';
  if (pathname === '/catalogue') return !brand || brand !== 'PROMO';
  return pathname.startsWith('/products/') || pathname.startsWith('/p/');
}
