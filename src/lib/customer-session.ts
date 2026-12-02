import 'server-only';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { getSessionProfile } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { BRAND_COOKIE, PRICE_MODE_COOKIE, type BrandView } from '@/lib/catalogue-shared';
import type { ActiveCustomer, HealthStatus, Segment } from '@/lib/customer-shared';
import { decodePresentCookie, encodePresentCookie, PRESENT_COOKIE, PRESENT_MAX_AGE_S, safeEqual, sign } from '@/lib/present-cookie';

export { decodePresentCookie, encodePresentCookie, PRESENT_COOKIE, verifyPresentPin } from '@/lib/present-cookie';

/**
 * The active customer visit lives in an HttpOnly, signed, expiring cookie: `customerId.visitId.expiry.signature`.
 * The cookie only NAMES the visit. Everything that matters (segment, name, whether the viewer may see it at all) is
 * re-read from the database through the viewer's own session on each request, so a forged, stale or foreign cookie
 * resolves to "no active customer" and a warehouse user can never resolve one (RLS returns nothing).
 */
export const VISIT_COOKIE = 'indfurn_visit';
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
  if (!safeEqual(sig, sign(`${customerId}.${visitId}.${exp}`))) return null;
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
  const profile = await getSessionProfile();
  if (!profile) return null;
  const supabase = await createClient();
  const [{ data: visit }, { data: customer }] = await Promise.all([
    supabase.from('customer_visits').select('id, customer_id, handled_by').eq('id', parsed.visitId).maybeSingle(),
    supabase.from('customers').select('id, full_name, business_name, segment, gst_health_status').eq('id', parsed.customerId).maybeSingle(),
  ]);
  // The visit must belong to this customer AND to the signed-in person: a cookie left on a shared tablet never carries over to the next login.
  if (!visit || !customer || visit.customer_id !== customer.id || visit.handled_by !== profile.id) return null;
  return {
    customerId: customer.id,
    visitId: visit.id,
    full_name: customer.full_name,
    business_name: customer.business_name,
    segment: customer.segment as Segment,
    gst_health_status: customer.gst_health_status as HealthStatus,
  };
});

/** Server actions only. Starts presenting to this customer: sets the visit cookie and the brand pool, resets the DP/MRP presentation choice. */
export async function activateVisit(customerId: string, visitId: string, brand: BrandView) {
  const jar = await cookies();
  jar.set(VISIT_COOKIE, encodeVisitCookie(customerId, visitId), await cookieOptions());
  jar.set(BRAND_COOKIE, brand, { httpOnly: true, sameSite: 'lax', secure: await isHttpsRequest(), path: '/', maxAge: MAX_AGE_S });
  jar.delete(PRICE_MODE_COOKIE); // a new customer starts from that segment's default (dealers: DP + MRP, retail/architect: MRP only)
}

export async function deactivateVisit() {
  const jar = await cookies();
  jar.delete(VISIT_COOKIE);
  jar.delete(PRICE_MODE_COOKIE);
}

/** Customer view is on for THIS person: a valid cookie made by someone else (shared tablet) is ignored. */
export async function getPresenting(userId: string): Promise<boolean> {
  return decodePresentCookie((await cookies()).get(PRESENT_COOKIE)?.value)?.uid === userId;
}

/** Server actions only. */
export async function startPresenting(userId: string, pin: string) {
  (await cookies()).set(PRESENT_COOKIE, encodePresentCookie(userId, pin), { ...(await cookieOptions()), maxAge: PRESENT_MAX_AGE_S });
}

/** Server actions only: the PIN exit, and every sign-in / sign-out. Deliberately not part of deactivateVisit(). */
export async function stopPresenting() {
  (await cookies()).delete(PRESENT_COOKIE);
}
