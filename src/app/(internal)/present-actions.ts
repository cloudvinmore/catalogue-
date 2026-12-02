'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorizePermission } from '@/lib/auth/session';
import { canAccess } from '@/lib/auth/permissions';
import { deactivateVisit, getPresenting, PRESENT_COOKIE, startPresenting, stopPresenting, verifyPresentPin } from '@/lib/customer-session';
import { rateLimit, resetRateLimit } from '@/lib/rate-limit';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';

const pinSchema = z.string().regex(/^\d{4}$/);
const MAX_WRONG = 5;

/** Hand the tablet to the customer. The PIN chosen now is what ends customer view. */
export async function enterPresentMode(pin: string): Promise<ActionResult> {
  const auth = await authorizePermission('view_catalogue');
  if (!auth.ok) return auth;
  const { profile } = auth;
  if (!canAccess(profile, 'view_mrp') || !(profile.role === 'super_admin' || canAccess(profile, 'manage_customers'))) {
    return { ok: false, error: 'Your account is not allowed to do this.' };
  }
  if (!pinSchema.safeParse(pin).success) return { ok: false, error: 'Enter 4 digits.' };
  // Already presenting: the PIN cannot be replaced by whoever is holding the tablet.
  if (await getPresenting(profile.id)) return { ok: false, error: 'Customer view is already on.' };
  await startPresenting(profile.id, pin);
  revalidatePath('/', 'layout');
  return { ok: true };
}

/** Five wrong PINs in five minutes end the visit and sign out: a customer guessing never reaches the staff screens. */
export async function exitPresentMode(pin: string): Promise<{ ok: true } | { ok: false; error: string; signedOut?: boolean }> {
  const auth = await authorizePermission('view_catalogue');
  if (!auth.ok) return auth;
  const key = `present-exit:${auth.profile.id}`;
  if (await getPresenting(auth.profile.id)) {
    const raw = (await cookies()).get(PRESENT_COOKIE)?.value;
    if (!pinSchema.safeParse(pin).success || !verifyPresentPin(raw, pin)) {
      // The limiter allows four; the fifth wrong PIN is refused by it and signs out.
      if (rateLimit(key, MAX_WRONG - 1, 5 * 60_000).ok) return { ok: false, error: 'Wrong PIN' };
      resetRateLimit(key);
      await deactivateVisit();
      await stopPresenting();
      const supabase = await createClient();
      await supabase.auth.signOut();
      return { ok: false, error: 'Too many wrong PINs. Signed out.', signedOut: true };
    }
  }
  resetRateLimit(key);
  await stopPresenting();
  revalidatePath('/', 'layout');
  return { ok: true };
}
