import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';

/**
 * Whether complaints are open for the signed-in dealer's firm (044: the owner's switch, or the firm is a pilot). Asked with
 * the dealer's own session and once per request. Anything but a clear yes is closed, including a database without 044.
 * The database refuses a closed firm's complaint by itself; this only decides what the dealer app shows.
 */
export const dealerComplaintsOpen = cache(async (): Promise<boolean> => {
  const { data, error } = await (await createClient()).rpc('my_dealer_complaints_open');
  if (error) {
    console.error('[dealer] complaints gate', error.message);
    return false;
  }
  return data === true;
});

/** For every /dealer/complaints/* page, after its sign-in check. */
export async function requireDealerComplaintsOpen(): Promise<void> {
  if (!(await dealerComplaintsOpen())) redirect('/dealer');
}
