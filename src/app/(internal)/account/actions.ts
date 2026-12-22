'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorize } from '@/lib/auth/session';
import { INTERNAL_ROLES } from '@/lib/types';
import { createClient } from '@/lib/supabase/server';
import { headers } from 'next/headers';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { employeeEmail } from '@/lib/auth/employee';
import { accountLocked, recordFailure, signInKey } from '@/lib/auth/attempts';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { newPasswordSchema, type OwnPasswordState } from '@/lib/validation/password';
import { mobile } from '@/lib/validation/employee';
import type { ActionResult } from '@/lib/utils';

/** Removes one of the caller's own registered devices (RLS only lets a user delete their own rows). */
export async function removePasskey(id: string): Promise<{ ok: boolean; error?: string }> {
  const auth = await authorize(INTERNAL_ROLES);
  if (!auth.ok) return auth;
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: 'This device could not be found. Refresh the page and try again.' };
  const supabase = await createClient();
  const { error, count } = await supabase.from('user_passkeys').delete({ count: 'exact' }).eq('id', id);
  if (error) return { ok: false, error: 'Unable to remove that device. Please try again.' };
  if (!count) return { ok: false, error: 'This device has already been removed.' };
  revalidatePath('/account');
  return { ok: true };
}

const ownCardSchema = z.strictObject({
  phone: mobile.optional(),
  show_phone_on_card: z.boolean().optional(),
  show_emergency_on_card: z.boolean().optional(),
});

/**
 * Your OWN phone and card choices. update_own_card (018/053) writes only those columns of auth.uid(). Your ID photo is not
 * yours to change: Graphics & Digital Marketing manage it, and a key such as avatar_path is refused here and in Postgres.
 */
export async function updateOwnCard(input: unknown): Promise<ActionResult> {
  const auth = await authorize(INTERNAL_ROLES);
  if (!auth.ok) return auth;
  const parsed = ownCardSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Unable to process this request. Please try again.' };
  const { phone } = parsed.data;
  const supabase = await createClient();
  const change = { ...parsed.data, ...(phone === undefined ? {} : { phone: phone || null }) };
  const { error } = await supabase.rpc('update_own_card', { p_change: change });
  if (error) return { ok: false, error: 'Unable to save changes. Check your connection and try again.' };
  // Phone and the card choice show on /account and the person's public card only; nothing in the shell (name, photo, badges) moved.
  revalidatePath('/account');
  return { ok: true };
}

/** `field: 'current'` puts the message under that box. */

/**
 * Change your own password from /account. The current password is checked first (an unlocked tablet must not be enough to
 * take over the account), on a throwaway client that keeps no session, and wrong guesses count towards the same per-account
 * limiter as the sign-in doors. The new password is then set through the person's own session.
 */
export async function changeOwnPassword(_prev: OwnPasswordState, formData: FormData): Promise<OwnPasswordState> {
  const auth = await authorize(INTERNAL_ROLES);
  if (!auth.ok) return { error: auth.error };
  const code = auth.profile.employee_code;
  if (!code) return { error: 'Your account has no Staff ID. Contact your manager to reset your password.' };
  const current = z.string().min(1).max(200).safeParse(formData.get('current') ?? '');
  if (!current.success) return { error: 'Enter your current password.' };
  const parsed = newPasswordSchema.safeParse({ password: formData.get('password') ?? '', confirm: formData.get('confirm') ?? '' });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Review the highlighted fields.' };
  if (parsed.data.password === current.data) return { error: 'Choose a password different from the current one.' };

  const ip = clientIp(await headers());
  if (!rateLimit(`own-password:${auth.profile.id}:${ip}`, 5, 15 * 60_000).ok) return { error: 'Too many attempts. Please try again in 15 minutes.' };
  const key = signInKey(code);
  const lock = await accountLocked(key, { ip });
  if (lock.locked) return { error: `Too many attempts. Please try again in ${lock.retryAfterMin} min.` };

  const check = createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: verified, error: wrong } = await check.auth.signInWithPassword({ email: employeeEmail(code), password: current.data });
  if (wrong || verified.user?.id !== auth.profile.id) {
    await recordFailure(key, ip);
    return { error: 'Current password is incorrect', field: 'current' };
  }
  await check.auth.signOut({ scope: 'local' });

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) return { error: /different/i.test(error.message) ? 'Choose a password different from your recent one.' : 'Unable to change the password. Please try again.' };
  return { done: true };
}
