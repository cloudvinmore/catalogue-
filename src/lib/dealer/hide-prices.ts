import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { sign, verifies } from '@/lib/cookie-sign';
import { isHttpsRequest } from '@/lib/customer-session';
import { DEALER_HIDE_COOKIE, DEALER_HIDE_MAX_AGE_S, DEALER_HIDE_VALUE_RE } from './hide-prices-shared';

/**
 * Signed HttpOnly cookie (the present-mode pattern). While it is set the server selects no price column at all, so a
 * hidden screen holds no price rather than a covered one.
 */
export const pricesHidden = cache(async (): Promise<boolean> => {
  const match = DEALER_HIDE_VALUE_RE.exec((await cookies()).get(DEALER_HIDE_COOKIE)?.value ?? '');
  if (!match) return false;
  const [, expiry, mac] = match;
  return verifies(`dealerhide:${expiry}`, mac) && Number(expiry) >= Math.floor(Date.now() / 1000);
});

/** Server actions and route handlers only. */
export async function setPricesHidden(hidden: boolean) {
  const jar = await cookies();
  if (!hidden) {
    jar.delete(DEALER_HIDE_COOKIE);
    return;
  }
  const body = `dealerhide:${Math.floor(Date.now() / 1000) + DEALER_HIDE_MAX_AGE_S}`;
  jar.set(DEALER_HIDE_COOKIE, `${body}.${sign(body)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: await isHttpsRequest(),
    path: '/',
    maxAge: DEALER_HIDE_MAX_AGE_S,
  });
}
