'use server';

import { removeMedia } from '@/lib/storage-urls';
import { canEditOwnAvatar } from '@/lib/auth/permissions';
import { PHOTO_LOCKED } from '@/lib/staff-card-write';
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
import { newPasswordSchema } from '@/lib/validation/password';
import { mobile } from '@/lib/validation/employee';
import type { ActionResult } from '@/lib/utils';

/** Removes one of the caller's own registered devices (RLS only lets a user delete their own rows). */
export async function removePasskey(id: string): Promise<{ ok: boolean; error?: string }> {
  const auth = await authorize(INTERNAL_ROLES);
  if (!auth.ok) return auth;
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: 'Unknown device.' };
  const supabase = await createClient();
  const { error, count } = await supabase.from('user_passkeys').delete({ count: 'exact' }).eq('id', id);
  if (error) return { ok: false, error: 'Could not remove that device.' };
  if (!count) return { ok: false, error: 'That device is already gone.' };
  revalidatePath('/account');
  return { ok: true };
}

const ownCardSchema = z.strictObject({
  phone: mobile.optional(),
  show_phone_on_card: z.boolean().optional(),
  avatar_path: z.string().max(200).nullable().optional(),
});

/**
 * Your OWN phone, card choice and (for those allowed, see canEditOwnAvatar) photo. update_own_card (015) writes only those
 * columns of auth.uid(); there is no way to change a role, flag or the card link from here.
 */
export async function updateOwnCard(input: unknown): Promise<ActionResult> {
  const auth = await authorize(INTERNAL_ROLES);
  if (!auth.ok) return auth;
  const parsed = ownCardSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'That change is not valid.' };
  const own = auth.profile.id;
  const { phone, avatar_path } = parsed.data;
  // Before Storage or the database is touched. 017 enforces the same rule in Postgres.
  if (avatar_path !== undefined && !canEditOwnAvatar(auth.profile)) return { ok: false, error: PHOTO_LOCKED };
  if (avatar_path && !avatar_path.startsWith(`${own}/`)) return { ok: false, error: 'That photo is not valid.' };

  const supabase = await createClient();
  const { data: before } = await supabase.from('profiles').select('avatar_path').eq('id', own).maybeSingle();
  const change = { ...parsed.data, ...(phone === undefined ? {} : { phone: phone || null }) };
  const { error } = await supabase.rpc('update_own_card', { p_change: change });
  if (error) {
    if (avatar_path) await removeMedia(supabase, 'staff-avatars', [avatar_path]);
    return { ok: false, error: 'Your details were not saved.' };
  }
  const old = before?.avatar_path;
  if (avatar_path !== undefined && old && old !== avatar_path) await removeMedia(supabase, 'staff-avatars', [old]);
  revalidatePath('/', 'layout');
  return { ok: true };
}

/** `field: 'current'` puts the message under that box. */
export type OwnPasswordState = { error?: string; field?: 'current'; done?: boolean };

/**
 * Change your own password from /account. The current password is checked first (an unlocked tablet must not be enough to
 * take over the account), on a throwaway client that keeps no session, and wrong guesses count towards the same per-account
 * limiter as the sign-in doors. The new password is then set through the person's own session.
 */
export async function changeOwnPassword(_prev: OwnPasswordState, formData: FormData): Promise<OwnPasswordState> {
  const auth = await authorize(INTERNAL_ROLES);
  if (!auth.ok) return { error: auth.error };
  const code = auth.profile.employee_code;
  if (!code) return { error: 'Your account has no employee ID. Ask the owner to reset your password.' };
  const current = z.string().min(1).max(200).safeParse(formData.get('current') ?? '');
  if (!current.success) return { error: 'Enter your current password.' };
  const parsed = newPasswordSchema.safeParse({ password: formData.get('password') ?? '', confirm: formData.get('confirm') ?? '' });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check both fields.' };
  if (parsed.data.password === current.data) return { error: 'Choose a password different from the current one.' };

  const ip = clientIp(await headers());
  if (!rateLimit(`own-password:${auth.profile.id}:${ip}`, 5, 15 * 60_000).ok) return { error: 'Too many attempts. Try again in 15 min.' };
  const key = signInKey(code);
  const lock = await accountLocked(key);
  if (lock.locked) return { error: `Too many attempts. Try again in ${lock.retryAfterMin} min.` };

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
  if (error) return { error: /different/i.test(error.message) ? 'Choose a password you have not just used.' : 'Could not change the password. Try again.' };
  return { done: true };
}
