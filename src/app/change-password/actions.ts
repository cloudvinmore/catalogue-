'use server';

import { redirect } from 'next/navigation';
import { getHomeRouteForUser } from '@/lib/auth/permissions';
import { getSessionProfile } from '@/lib/auth/session';
import { mayReplaceTemporaryPassword } from '@/lib/auth/temporary-password';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { newPasswordSchema } from '@/lib/validation/password';

export type ChangeState = { error?: string };

/**
 * Replace a temporary password. Deliberately not `authorize()`: that refuses people who still have to do this.
 * The password changes through the person's own session; only the flag needs the service role (migration 011).
 */
export async function changePassword(_prev: ChangeState, formData: FormData): Promise<ChangeState> {
  const profile = await getSessionProfile();
  if (!profile) redirect('/login');
  // Only a temporary password may be replaced without the current one; everyone else uses /account (current password + limiter).
  if (!mayReplaceTemporaryPassword(profile)) redirect(getHomeRouteForUser(profile));
  const parsed = newPasswordSchema.safeParse({ password: formData.get('password') ?? '', confirm: formData.get('confirm') ?? '' });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Review the highlighted fields.' };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) return { error: /different/i.test(error.message) ? 'Choose a password different from your recent one.' : 'Unable to change the password. Please try again.' };

  const { error: flagError } = await createAdminClient().from('profiles').update({ must_change_password: false }).eq('id', profile.id).eq('must_change_password', true);
  if (flagError) return { error: 'Your password was changed, but your account was not updated. Please try again.' };
  redirect(getHomeRouteForUser(profile));
}
