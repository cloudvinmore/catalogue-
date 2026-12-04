'use server';

import { redirect } from 'next/navigation';
import { getHomeRouteForUser } from '@/lib/auth/permissions';
import { getSessionProfile } from '@/lib/auth/session';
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
  const parsed = newPasswordSchema.safeParse({ password: formData.get('password') ?? '', confirm: formData.get('confirm') ?? '' });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check both fields.' };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) return { error: /different/i.test(error.message) ? 'Choose a password you have not just used.' : 'Could not change the password. Try again.' };

  const { error: flagError } = await createAdminClient().from('profiles').update({ must_change_password: false }).eq('id', profile.id);
  if (flagError) return { error: 'The password changed, but the account was not updated. Try again.' };
  redirect(getHomeRouteForUser(profile));
}
