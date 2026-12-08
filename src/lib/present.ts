import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { sign, verifies } from '@/lib/cookie-sign';
import { isHttpsRequest } from '@/lib/customer-session';
import { PRESENT_COOKIE, PRESENT_MAX_AGE_S, PRESENT_VALUE_RE, type PresentPrices } from '@/lib/present-shared';

/**
 * The signed, HttpOnly cookie that says this tablet is facing a customer. getViewer reads it and narrows what the server
 * selects, so a presented page holds no dealer price (and in 'none' no price at all), not a hidden one.
 */
export const getPresentMode = cache(async (): Promise<PresentPrices | null> => {
  const match = PRESENT_VALUE_RE.exec((await cookies()).get(PRESENT_COOKIE)?.value ?? '');
  if (!match) return null;
  const [, prices, expiry, mac] = match;
  if (!verifies(`present:${prices}:${expiry}`, mac) || Number(expiry) < Math.floor(Date.now() / 1000)) return null;
  return prices as PresentPrices;
});

/** Server actions and route handlers only. */
export async function startPresentMode(prices: PresentPrices) {
  const body = `present:${prices}:${Math.floor(Date.now() / 1000) + PRESENT_MAX_AGE_S}`;
  (await cookies()).set(PRESENT_COOKIE, `${body}.${sign(body)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: await isHttpsRequest(),
    path: '/',
    maxAge: PRESENT_MAX_AGE_S,
  });
}

/** Stop presenting; also runs at every sign-in, sign-out and lock. */
export async function clearPresentMode() {
  (await cookies()).delete(PRESENT_COOKIE);
}
