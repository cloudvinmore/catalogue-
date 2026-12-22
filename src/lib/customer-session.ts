import 'server-only';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { getSessionProfile } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { sessionIdOf } from '@/lib/device/device-key';
import { BRAND_COOKIE, PRICE_MODE_COOKIE, parseBrandView, type BrandView } from '@/lib/catalogue-shared';
import { VISIT_COOKIE, isB2B, type ActiveCustomer, type HealthStatus, type Segment } from '@/lib/customer-shared';
import { sign, verifies } from '@/lib/cookie-sign';
import { clearSlideshowFilter } from '@/lib/kiosk-cookie';

/**
 * The active customer visit lives in an HttpOnly, signed, expiring cookie: `customerId.visitId.expiry.signature`.
 * The cookie only NAMES the visit. Everything that matters (segment, name, whether the viewer may see it at all) is
 * re-read from the database through the viewer's own session on each request, so a forged, stale or foreign cookie
 * resolves to "no active customer" and a warehouse user can never resolve one (RLS returns nothing).
 * A visit that was closed, handed over, is 12 hours old or is held by another sign-in session (037) is no customer either, so
 * a stale cookie on a second device can never add to the order.
 * The catalogue the visit is locked to is `customer_visits.brand_presented`, read with the visit: the single source of truth for
 * the brand while a visit is open (the brand cookie and `?brand=` are ignored then).
 */
const MAX_AGE_S = 12 * 60 * 60;

export function encodeVisitCookie(customerId: string, visitId: string, now = Date.now()): string {
  const body = `${customerId}.${visitId}.${Math.floor(now / 1000) + MAX_AGE_S}`;
  return `${body}.${sign(body)}`;
}

export function decodeVisitCookie(raw: string | undefined, now = Date.now()): { customerId: string; visitId: string } | null {
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 4) return null;
  const [customerId, visitId, exp, sig] = parts;
  if (!verifies(`${customerId}.${visitId}.${exp}`, sig)) return null;
  if (Number(exp) < Math.floor(now / 1000)) return null;
  return { customerId, visitId };
}

/**
 * `Secure` follows the scheme the browser actually used (x-forwarded-proto from a tunnel / reverse proxy), not NODE_ENV: a Secure
 * cookie is dropped by Safari on http://localhost, and a tunnel is https even while Next runs in dev.
 */
export async function isHttpsRequest(): Promise<boolean> {
  const h = await headers();
  const proto = h.get('x-forwarded-proto')?.split(',')[0].trim();
  return proto ? proto === 'https' : process.env.NODE_ENV === 'production' && !/^localhost(:\d+)?$/i.test(h.get('host') ?? '');
}

export async function cookieOptions() {
  return { httpOnly: true, sameSite: 'lax' as const, path: '/', maxAge: MAX_AGE_S, secure: await isHttpsRequest() };
}

/** The customer being presented to right now, or null. Cached per request (many components ask). */
export const getActiveCustomer = cache(async (): Promise<ActiveCustomer | null> => {
  const parsed = decodeVisitCookie((await cookies()).get(VISIT_COOKIE)?.value);
  if (!parsed) return null;
  const supabase = await createClient();
  // The two reads start together with the session read (one round trip, not two in a row). They run under the person's own
  // token, so RLS and the registered-session rule decide what comes back; the rows are used only after the verified profile
  // check below, and a signed-out, blocked or foreign session gets nothing from them.
  const [profile, { data: visit }, { data: customer }, { data: auth }] = await Promise.all([
    getSessionProfile(),
    supabase.from('customer_visits').select('id, customer_id, handled_by, brand_presented, visited_at, ended_at, active_session_id').eq('id', parsed.visitId).maybeSingle(),
    supabase.from('customers').select('id, full_name, business_name, segment, gst_health_status').eq('id', parsed.customerId).maybeSingle(),
    supabase.auth.getSession(), // only the session_id claim is read; the queries above are what verify the token
  ]);
  if (!profile) return null;
  // The visit must belong to this customer AND to the signed-in person: a cookie left on a shared tablet never carries over to the next login.
  if (!visit || !customer || visit.customer_id !== customer.id || visit.handled_by !== profile.id) return null;
  if (visit.ended_at || Date.now() - new Date(visit.visited_at).getTime() >= MAX_AGE_S * 1000) return null;
  if (visit.active_session_id && visit.active_session_id !== sessionIdOf(auth.session?.access_token)) return null;
  return {
    customerId: customer.id,
    visitId: visit.id,
    brand: parseBrandView(visit.brand_presented) ?? 'BOTH', // a visit saved without a brand shows everything, never a guess
    full_name: customer.full_name,
    business_name: customer.business_name,
    segment: customer.segment as Segment,
    gst_health_status: customer.gst_health_status as HealthStatus,
  };
});

/**
 * Server actions only. Starts presenting to this customer: sets the visit cookie, remembers the brand (the visit row is what
 * the server reads while the visit is open) and resets the DP/MRP presentation choice. A customer who is not B2B is written
 * 'mrp' explicitly, so no earlier dealer-price choice of this device can survive into their visit.
 */
export async function activateVisit(customerId: string, visitId: string, brand: BrandView, segment: Segment) {
  const jar = await cookies();
  const secure = await isHttpsRequest();
  jar.set(VISIT_COOKIE, encodeVisitCookie(customerId, visitId), await cookieOptions());
  jar.set(BRAND_COOKIE, brand, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: MAX_AGE_S });
  if (isB2B(segment)) jar.delete(PRICE_MODE_COOKIE); // dealers start from DP + MRP
  else jar.set(PRICE_MODE_COOKIE, 'mrp', { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: MAX_AGE_S });
  await clearSlideshowFilter(); // a visit opening clears any earlier slideshow filter
}

export async function deactivateVisit() {
  const jar = await cookies();
  jar.delete(VISIT_COOKIE);
  jar.delete(PRICE_MODE_COOKIE);
  await clearSlideshowFilter(); // cleared on sign-in, sign-out, lock, and visit close
}
