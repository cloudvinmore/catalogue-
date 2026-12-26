'use server';

import { cookies, headers } from 'next/headers';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { isHttpsRequest } from '@/lib/customer-session';
import { revalidatePath } from 'next/cache';
import { lockSession } from '@/app/login/actions';
import { authorizePermission, getSessionProfile } from '@/lib/auth/session';
import { canAccess, isShowroomClosed } from '@/lib/auth/permissions';
import { employeeEmail } from '@/lib/auth/employee';
import { isInternalRole } from '@/lib/auth/roles';
import { PRESENT_EXIT_MAX_FAILURES, clearFailures, presentExitFailures, presentExitKey, recordPresentExitFailure } from '@/lib/auth/attempts';
import { BRAND_VIEWS, PRICE_MODE_COOKIE, type BrandView, type CatalogueCard, type PriceMode } from '@/lib/catalogue-shared';
import { isB2B } from '@/lib/customer-shared';
import { getHeroBannerSlides, getViewer, listCatalogueInStock, lockedBrandView, type HeroSlide } from '@/lib/catalogue';
import { getPromoCatalogueState } from '@/lib/promo';
import { SUPABASE_ANON_KEY, SUPABASE_URL, assertPublicEnv } from '@/lib/env';
import { logPriceAudit } from '@/lib/price-audit';
import { clearPresentMode, getPresentMode, startPresentMode } from '@/lib/present';
import type { PresentPrices } from '@/lib/present-shared';
import { clientIp } from '@/lib/rate-limit';
import type { ActionResult } from '@/lib/utils';
import { SIGNED_OUT_ERROR } from '@/lib/auth/messages';

/** Presentation toggle for people with view_mrp: MRP only (customer-safe) or DP + MRP (dealer view, needs view_dp). */
export async function setPriceMode(mode: PriceMode): Promise<ActionResult> {
  const auth = await authorizePermission('view_mrp');
  if (!auth.ok) return auth;
  if (mode !== 'mrp' && mode !== 'dealer') return { ok: false, error: 'This price view could not be found. Refresh the page and try again.' };
  if (mode === 'dealer' && !canAccess(auth.profile, 'view_dp')) return { ok: false, error: 'Dealer price is not available for your account.' };
  const viewer = await getViewer();
  // Dealer price is refused while a customer who is not B2B is in session (retail, architect), whatever the role, and in Present mode.
  if (mode === 'dealer' && viewer?.customer && !isB2B(viewer.customer.segment)) {
    return { ok: false, error: 'Dealer price is not shown to retail buyers and architects. They see MRP only.' };
  }
  if (viewer?.priceLocked && mode === 'dealer') {
    return { ok: false, error: viewer.lockReason === 'present' ? 'End the presentation to view dealer price.' : 'Dealer price is not shown to retail buyers and architects.' };
  }

  (await cookies()).set(PRICE_MODE_COOKIE, mode, {
    httpOnly: true,
    sameSite: 'lax',
    secure: await isHttpsRequest(),
    path: '/',
    maxAge: 12 * 60 * 60, // one working day; defaults back to MRP only
  });
  if (mode === 'dealer') await logPriceAudit(auth.profile, 'SWITCH_B2B_MODE', { customer: viewer?.customer ?? null });
  revalidatePath('/', 'layout');
  return { ok: true };
}

const BeginPresenting = z.object({ brand: z.enum(BRAND_VIEWS), prices: z.enum(['mrp', 'none']) });

/**
 * Turns the screen to a customer, locked to ONE catalogue (VESLA, Wonderwud or General alone, or all brands) and to MRP or no prices.
 * Needs view_catalogue and view_mrp. With a customer in session the catalogue is the one chosen for that visit (the browser's
 * `brand` is ignored); without one it is the catalogue on screen. It also drops the price view to MRP, so leaving never jumps
 * straight back to dealer price. It refuses while a lock is already on: the catalogue of a presented screen can never be widened
 * from the screen itself. Leaving takes `exitPresentMode`.
 */
export async function beginPresenting(brand: BrandView, prices: PresentPrices = 'mrp'): Promise<ActionResult> {
  const auth = await authorizePermission('view_catalogue');
  if (!auth.ok) return auth;
  const parsed = BeginPresenting.safeParse({ brand, prices });
  if (!parsed.success) return { ok: false, error: 'This presentation setting could not be found. Refresh the page and try again.' };
  if (!canAccess(auth.profile, 'view_mrp') || isShowroomClosed(auth.profile)) return { ok: false, error: 'Presentations are not available for your account.' };
  const viewer = await getViewer();
  if (viewer?.present) return { ok: false, error: 'A presentation is already active. End it first.' };
  let pool: BrandView = viewer?.customer ? viewer.customer.brand : parsed.data.brand;
  // Allow presenting the live Promotions catalogue during a customer visit without ending the visit.
  if (parsed.data.brand === 'PROMO') {
    const promo = await getPromoCatalogueState();
    if (!promo.live || promo.count <= 0) return { ok: false, error: 'Promotions catalogue is not currently live.' };
    pool = 'PROMO';
  }

  await startPresentMode({ uid: auth.profile.id, brand: pool, prices: parsed.data.prices });
  (await cookies()).set(PRICE_MODE_COOKIE, 'mrp', { httpOnly: true, sameSite: 'lax', secure: await isHttpsRequest(), path: '/', maxAge: 12 * 60 * 60 });
  revalidatePath('/', 'layout');
  return { ok: true };
}

export type ExitPresentResult =
  | { ok: true }
  | { ok: false; error: string; attemptsLeft?: number; signedOut?: undefined }
  /** The session was ended (too many wrong passwords, or the presentation timed out): go to `redirectTo`. */
  | { ok: false; error: string; signedOut: true; redirectTo: string };

/** The session ends for this device only (like Lock now): present cookie, visit and registered session go; the next sign-in starts clean. */
async function endPresentSession(uid: string, error: string): Promise<ExitPresentResult> {
  await clearFailures(presentExitKey(uid));
  const { redirect } = await lockSession('/', 'manual'); // clears the present cookie and the visit, ends this device's session, picks the right door
  return { ok: false, error, signedOut: true, redirectTo: redirect };
}

/**
 * Leaves Present mode. The person at the tablet types the password of the account that is signed in; it is checked against
 * Supabase Auth on a throwaway client that stores no cookie, so the registered session (migration 034) is never touched. A wrong
 * password is counted; the fifth in 15 minutes ends the session instead (fail-closed). A presentation past its 4 hours ends the
 * session too, rather than silently handing the staff screens back.
 */
export async function exitPresentMode(password: string): Promise<ExitPresentResult> {
  const profile = await getSessionProfile();
  if (!profile || !isInternalRole(profile.role)) {
    return { ok: false, error: SIGNED_OUT_ERROR, signedOut: true, redirectTo: '/login?expired=1' };
  }
  const present = await getPresentMode(profile.id);
  if (!present) {
    // Nothing is locked for this person (no cookie, or one that is not theirs): just make sure no stale one stays.
    await clearPresentMode();
    revalidatePath('/', 'layout');
    return { ok: true };
  }
  if (present.expired) return endPresentSession(profile.id, 'The presentation has expired. Please sign in again.');

  const typed = z.string().min(1).max(200).safeParse(password);
  if (!typed.success) return { ok: false, error: 'Enter your password.' };
  if (!profile.employee_code) return { ok: false, error: 'Your account has no Staff ID. Contact your manager to reset your password.' };

  const failures = await presentExitFailures(profile.id);
  if (failures === null) return { ok: false, error: 'Unable to check your password. Please try again.' };
  if (failures >= PRESENT_EXIT_MAX_FAILURES) return endPresentSession(profile.id, 'Too many incorrect passwords. Please sign in again.');

  assertPublicEnv();
  const check = createSupabaseClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await check.auth.signInWithPassword({ email: employeeEmail(profile.employee_code), password: typed.data });
  const verified = !error && data.user?.id === profile.id;
  // Discard the throwaway session (scope 'local' = that one session only; the person's own signed-in session is a different one).
  if (data?.session) await check.auth.signOut({ scope: 'local' });

  if (!verified) {
    const used = (await recordPresentExitFailure(profile.id, clientIp(await headers()))) ?? failures + 1;
    const left = PRESENT_EXIT_MAX_FAILURES - used;
    if (left <= 0) return endPresentSession(profile.id, 'Too many incorrect passwords. Please sign in again.');
    return { ok: false, error: 'Incorrect password', attemptsLeft: left };
  }

  await clearFailures(presentExitKey(profile.id));
  await clearPresentMode();
  revalidatePath('/', 'layout');
  return { ok: true };
}

/** Loads one collection's Home banner slides on demand (used by `BrandPanel` so Home only signs the visible pool initially). */
export async function loadHeroSlides(view: BrandView): Promise<ActionResult<{ slides: HeroSlide[]; delayMs: number }>> {
  const auth = await authorizePermission('view_catalogue');
  if (!auth.ok) return auth;
  const parsed = z.enum(BRAND_VIEWS).safeParse(view);
  if (!parsed.success) return { ok: false, error: 'This collection could not be found.' };
  const viewer = await getViewer();
  const locked = lockedBrandView(viewer);
  // Promotions banners may be viewed while attending a customer (not during a locked presentation) when Promotions are live.
  const promoAllowed = parsed.data === 'PROMO' && !viewer?.present && (await getPromoCatalogueState()).live;
  if (locked && locked !== parsed.data && !promoAllowed) return { ok: false, error: 'Your screen is locked to another collection.' };
  try {
    return { ok: true, data: await getHeroBannerSlides(promoAllowed ? 'PROMO' : (locked ?? parsed.data)) };
  } catch (e) {
    console.error('[home] hero slides', e instanceof Error ? e.message : e);
    return { ok: false, error: 'Unable to load banners right now.' };
  }
}

/** New arrivals of one collection, for Home when another collection is chosen. The same list, lock and price guard as Home's own. */
export async function loadNewArrivals(view: BrandView): Promise<ActionResult<{ cards: CatalogueCard[] }>> {
  const auth = await authorizePermission('view_catalogue');
  if (!auth.ok) return auth;
  const parsed = z.enum(BRAND_VIEWS).exclude(['PROMO']).safeParse(view);
  if (!parsed.success) return { ok: false, error: 'This collection could not be found.' };
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: SIGNED_OUT_ERROR };
  const locked = lockedBrandView(viewer);
  if (locked && locked !== parsed.data) return { ok: false, error: 'Your screen is locked to another collection.' };
  try {
    return { ok: true, data: { cards: await listCatalogueInStock(viewer, { view: parsed.data, limit: 8, sort: 'newest' }) } };
  } catch (e) {
    console.error('[home] new arrivals', e instanceof Error ? e.message : e);
    return { ok: false, error: 'Unable to load new arrivals right now.' };
  }
}
