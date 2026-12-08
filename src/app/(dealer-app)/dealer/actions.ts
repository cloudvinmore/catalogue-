'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { authorizeDealer, readSession } from '@/lib/auth/session';
import { DEALER_LOGIN_PATH } from '@/lib/auth/portal';
import { endDeviceSession } from '@/lib/device/lock';
import { DEALER_TERMS_VERSION } from '@/lib/dealer/shared';

/** Signs this phone out. It stays registered: signing in again needs only the password. */
export async function dealerSignOut() {
  const { deviceBlocked } = await readSession();
  if (deviceBlocked) redirect('/auth/device-check');
  const supabase = await createClient();
  await endDeviceSession(supabase);
  await supabase.auth.signOut({ scope: 'local' });
  redirect(DEALER_LOGIN_PATH);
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
