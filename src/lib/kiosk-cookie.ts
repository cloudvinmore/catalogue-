import 'server-only';
import { cookies, headers } from 'next/headers';
import { decodeSlideshowFilterCookie, encodeSlideshowFilterCookie } from '@/lib/kiosk-cookie-codec';
import {
  SLIDESHOW_COOKIE_MAX_AGE_S,
  SLIDESHOW_FILTER_COOKIE,
  type SlideshowFilter,
} from '@/lib/kiosk-shared';

/*
 * Signed HttpOnly cookie holding the active showroom slideshow filter, bound to the signed-in
 * user's ID (12 h TTL, never placed in the URL). Zero imports from customer-session / present /
 * catalogue so every sign-in, sign-out, lock and visit open/close path can clear it cleanly.
 */

async function isHttps(): Promise<boolean> {
  const h = await headers();
  const proto = h.get('x-forwarded-proto')?.split(',')[0].trim();
  return proto ? proto === 'https' : process.env.NODE_ENV === 'production' && !/^localhost(:\d+)?$/i.test(h.get('host') ?? '');
}

export async function readSlideshowFilter(uid: string): Promise<SlideshowFilter | null> {
  return decodeSlideshowFilterCookie((await cookies()).get(SLIDESHOW_FILTER_COOKIE)?.value, uid);
}

export async function saveSlideshowFilter(uid: string, filter: SlideshowFilter): Promise<void> {
  (await cookies()).set(SLIDESHOW_FILTER_COOKIE, encodeSlideshowFilterCookie(uid, filter), {
    httpOnly: true,
    sameSite: 'lax',
    secure: await isHttps(),
    path: '/',
    maxAge: SLIDESHOW_COOKIE_MAX_AGE_S,
  });
}

export async function clearSlideshowFilter(): Promise<void> {
  (await cookies()).delete({ name: SLIDESHOW_FILTER_COOKIE, path: '/' });
}
