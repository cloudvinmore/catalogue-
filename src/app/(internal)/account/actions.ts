'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorize } from '@/lib/auth/session';
import { INTERNAL_ROLES } from '@/lib/types';
import { createClient } from '@/lib/supabase/server';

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
