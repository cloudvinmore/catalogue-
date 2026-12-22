import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { sign, verifies } from '@/lib/cookie-sign';
import { isHttpsRequest } from '@/lib/customer-session';
import { clearSlideshowFilter } from '@/lib/kiosk-cookie';
import type { BrandView } from '@/lib/catalogue-shared';
import {
  PRESENT_COOKIE,
  PRESENT_COOKIE_MAX_AGE_S,
  PRESENT_TTL_S,
  parsePresentCookie,
  presentBody,
  type PresentPrices,
  type PresentState,
} from '@/lib/present-shared';

/**
 * The signed, HttpOnly cookie that says this tablet is facing a customer, for ONE signed-in person and ONE brand pool.
 * getViewer reads it and narrows what the server selects, so a presented page holds no dealer price (and in 'none' no price at
 * all) and no product of another pool, not a hidden one. A cookie that is forged, foreign (another person's) or unsigned is null.
 * One that is genuine but past its signed expiry comes back `expired`: the screen stays locked and the shell signs the person out.
 */
export const getPresentMode = cache(async (uid: string): Promise<PresentState | null> => {
  const cookie = parsePresentCookie((await cookies()).get(PRESENT_COOKIE)?.value);
  if (!cookie || cookie.uid !== uid || !verifies(presentBody(cookie), cookie.mac)) return null;
  return { prices: cookie.prices, brand: cookie.brand, expiresAt: cookie.expiry, expired: cookie.expiry <= Math.floor(Date.now() / 1000) };
});

/** Server actions and route handlers only. */
export async function startPresentMode(input: { uid: string; brand: BrandView; prices: PresentPrices }) {
  const body = presentBody({ ...input, expiry: Math.floor(Date.now() / 1000) + PRESENT_TTL_S });
  (await cookies()).set(PRESENT_COOKIE, `${body}.${sign(body)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: await isHttpsRequest(),
    path: '/',
    maxAge: PRESENT_COOKIE_MAX_AGE_S,
  });
  await clearSlideshowFilter();
}

/** Stop presenting; also runs at every sign-in, sign-out and lock. Leaving Present mode by hand goes through `exitPresentMode` (password). */
export async function clearPresentMode() {
  (await cookies()).delete(PRESENT_COOKIE);
  await clearSlideshowFilter();
}
