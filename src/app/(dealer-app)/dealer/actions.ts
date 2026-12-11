'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { authorizeDealer, readSession } from '@/lib/auth/session';
import { DEALER_LOGIN_PATH } from '@/lib/auth/portal';
import { DEALER_REVEAL_MAX_FAILURES, clearFailures, countAttempt, dealerRevealKey } from '@/lib/auth/attempts';
import { dealerEmail } from '@/lib/auth/employee';
import { endDeviceSession } from '@/lib/device/lock';
import { setPricesHidden } from '@/lib/dealer/hide-prices';
import { DEALER_TERMS_VERSION } from '@/lib/dealer/shared';
import { SUPABASE_ANON_KEY, SUPABASE_URL, assertPublicEnv } from '@/lib/env';
import { clientIp } from '@/lib/rate-limit';

/** Ends this phone's session. It stays registered: signing in again needs only the password. */
async function endDealerSession() {
  const supabase = await createClient();
  await endDeviceSession(supabase);
  await supabase.auth.signOut({ scope: 'local' });
}

export async function dealerSignOut() {
  const { deviceBlocked } = await readSession();
  if (deviceBlocked) redirect('/auth/device-check');
  await endDealerSession();
  redirect(DEALER_LOGIN_PATH);
}

/** Hide this login's prices on this phone: one tap, no questions. Showing them again takes `revealDealerPrices`. */
export async function hideDealerPrices() {
  const auth = await authorizeDealer();
  if (!auth.ok) redirect(DEALER_LOGIN_PATH);
  await setPricesHidden(true);
  revalidatePath('/dealer', 'layout');
}

export type RevealResult =
  | { ok: true }
  | { ok: false; error: string; attemptsLeft?: number; redirectTo?: undefined }
  /** The session has ended (too many wrong passwords, or it was already gone): go to `redirectTo`. */
  | { ok: false; error: string; attemptsLeft?: undefined; redirectTo: string };

/**
 * The only way to show prices again. The password of the signed-in login is checked against Supabase Auth on a throwaway client
 * that stores no cookie, so this phone's registered session (034) is never touched. Every try is counted first; the fifth wrong
 * one in 15 minutes signs the phone out, and prices stay hidden.
 */
export async function revealDealerPrices(password: string): Promise<RevealResult> {
  const auth = await authorizeDealer();
  if (!auth.ok) return { ok: false, error: auth.error, redirectTo: DEALER_LOGIN_PATH };
  const { id, employee_code: code } = auth.profile;
  const typed = z.string().min(1).max(200).safeParse(password);
  if (!typed.success) return { ok: false, error: 'Enter your password.' };
  const unavailable: RevealResult = { ok: false, error: 'Could not check your password right now. Try again.' };
  if (!code) return unavailable;

  const key = dealerRevealKey(id);
  const lockOut = async (): Promise<RevealResult> => {
    await clearFailures(key); // the next sign-in proves the password, so it starts clean
    await endDealerSession();
    return { ok: false, error: 'Too many wrong passwords. Sign in to continue.', redirectTo: `${DEALER_LOGIN_PATH}?locked=1` };
  };

  const used = await countAttempt(key, clientIp(await headers()));
  if (used === null) return unavailable;
  if (used > DEALER_REVEAL_MAX_FAILURES) return lockOut();

  assertPublicEnv();
  const check = createSupabaseClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await check.auth.signInWithPassword({ email: dealerEmail(code), password: typed.data });
  const verified = !error && data.user?.id === id;
  // Discard the throwaway session (scope 'local' = that one session only; the registered session is a different one).
  if (data?.session) await check.auth.signOut({ scope: 'local' });

  if (!verified) {
    const left = DEALER_REVEAL_MAX_FAILURES - used;
    if (left <= 0) return lockOut();
    return { ok: false, error: 'Incorrect password', attemptsLeft: left };
  }

  await clearFailures(key);
  await setPricesHidden(false);
  revalidatePath('/dealer', 'layout');
  return { ok: true };
}

export type TermsState = { error?: string };

export async function acceptDealerTerms(_prev: TermsState, formData: FormData): Promise<TermsState> {
  const auth = await authorizeDealer();
  if (!auth.ok) return { error: auth.error };
  if (formData.get('accept') !== 'on') return { error: 'Tick the box to accept the terms.' };
  const { error } = await (await createClient()).rpc('dealer_accept_terms', { p_version: DEALER_TERMS_VERSION });
  if (error) {
    console.error('[dealer] accept terms', error.message);
    return { error: 'Could not save your acceptance. Try again.' };
  }
  revalidatePath('/dealer', 'layout');
  redirect('/dealer');
}
