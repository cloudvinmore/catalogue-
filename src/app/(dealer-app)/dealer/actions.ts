'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { authorizeDealer, readSession } from '@/lib/auth/session';
import { DEALER_LOGIN_PATH } from '@/lib/auth/portal';
import { DEALER_REVEAL_MAX_FAILURES, accountLocked, clearFailures, countAttempt, dealerRevealKey, recordFailure } from '@/lib/auth/attempts';
import { dealerEmail } from '@/lib/auth/employee';
import { endDeviceSession } from '@/lib/device/lock';
import { setPricesHidden } from '@/lib/dealer/hide-prices';
import { dealerAttemptKey } from '@/lib/dealer/registration';
import { AGREEMENT_CHANGED, agreementHash, recordAcceptance } from '@/lib/dealer/legal-record';
import { SUPABASE_ANON_KEY, SUPABASE_URL, assertPublicEnv } from '@/lib/env';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import { forgetPushOnThisBrowser } from '@/lib/notifications/subscriptions';
import { removeMedia } from '@/lib/storage-urls';
import { newPasswordSchema, type OwnPasswordState } from '@/lib/validation/password';
import type { ActionResult } from '@/lib/utils';
import { SIGNED_OUT_ERROR } from '@/lib/auth/messages';

/** Ends this phone's session. It stays registered: signing in again needs only the password. */
async function endDealerSession() {
  const supabase = await createClient();
  await endDeviceSession(supabase);
  await supabase.auth.signOut({ scope: 'local' });
}

export async function dealerSignOut() {
  const { profile, deviceBlocked } = await readSession();
  if (deviceBlocked) redirect('/auth/device-check');
  if (profile) await forgetPushOnThisBrowser(await createClient(), profile.id); // before the session goes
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
  const unavailable: RevealResult = { ok: false, error: 'Unable to check your password just now. Please try again.' };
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
  if (formData.get('accept') !== 'on') return { error: 'Select the box to accept the terms.' };
  const partnerId = auth.profile.employee_code;
  if (!partnerId) return { error: SIGNED_OUT_ERROR };
  if (formData.get('documentHash') !== agreementHash(partnerId)) return { error: AGREEMENT_CHANGED };
  if (!(await recordAcceptance(await createClient(), partnerId))) return { error: 'Unable to save your acceptance. Please try again.' };
  revalidatePath('/dealer', 'layout');
  redirect('/dealer');
}

const DealerPhoto = z.object({ profileId: z.uuid().optional(), path: z.string().max(300).nullable() });

/**
 * The photo of one team login: your own, or (the firm's login) one of your team's. The file is already uploaded with this
 * session; dealer_update_staff_avatar (038) is the gate, and whichever file ends up unused is removed here.
 */
export async function saveDealerPhoto(input: { profileId?: string; path: string | null }): Promise<ActionResult> {
  const auth = await authorizeDealer();
  if (!auth.ok) return auth;
  const parsed = DealerPhoto.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'That photo is not valid.' };
  const { profileId = auth.profile.id, path } = parsed.data;

  const supabase = await createClient();
  const { data: previous, error } = await supabase.rpc('dealer_update_staff_avatar', { p_profile_id: profileId, p_avatar_path: path });
  if (error) {
    console.error('[dealer] photo', error.message);
    // Storage rules keep a login to its own firm's folder, so this can only remove a file this caller could have uploaded.
    if (path) await removeMedia(supabase, STAFF_AVATAR_BUCKET, [path]);
    return { ok: false, error: 'Unable to save the photo. Please try again.' };
  }
  const old = previous as string | null;
  if (old && old !== path) await removeMedia(supabase, STAFF_AVATAR_BUCKET, [old]);
  revalidatePath('/dealer', 'layout'); // the header avatar too
  return { ok: true };
}

/**
 * Change this login's password. The current one is checked on a throwaway client that stores no cookie (an unlocked phone
 * must not be enough to take the account over), and wrong guesses count towards the same limiter as the dealer door.
 */
export async function changeDealerPassword(_prev: OwnPasswordState, formData: FormData): Promise<OwnPasswordState> {
  const auth = await authorizeDealer();
  if (!auth.ok) return { error: auth.error };
  const { id, employee_code: code } = auth.profile;
  if (!code) return { error: 'Your account has no Partner ID. Contact INDFURN.' };
  const current = z.string().min(1).max(200).safeParse(formData.get('current') ?? '');
  if (!current.success) return { error: 'Enter your current password.' };
  const parsed = newPasswordSchema.safeParse({ password: formData.get('password') ?? '', confirm: formData.get('confirm') ?? '' });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Review the highlighted fields.' };
  if (parsed.data.password === current.data) return { error: 'Choose a password different from the current one.' };

  const ip = clientIp(await headers());
  if (!rateLimit(`own-password:${id}:${ip}`, 5, 15 * 60_000).ok) return { error: 'Too many attempts. Please try again in 15 min.' };
  const key = dealerAttemptKey(code);
  const lock = await accountLocked(key, { ip });
  if (lock.locked) return { error: `Too many attempts. Please try again in ${lock.retryAfterMin} min.` };

  assertPublicEnv();
  const check = createSupabaseClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data, error: wrong } = await check.auth.signInWithPassword({ email: dealerEmail(code), password: current.data });
  if (wrong || data.user?.id !== id) {
    await recordFailure(key, ip);
    return { error: 'Current password is incorrect', field: 'current' };
  }
  await check.auth.signOut({ scope: 'local' });

  const { error } = await (await createClient()).auth.updateUser({ password: parsed.data.password });
  if (error) return { error: /different/i.test(error.message) ? 'Choose a password different from your recent one.' : 'Unable to change the password. Please try again.' };
  return { done: true };
}
