import 'server-only';
import { hashDeviceKey } from '@/lib/device/device-key';
import { readDeviceKey } from '@/lib/device/lock';
import type { createClient } from '@/lib/supabase/server';

/** This browser, named the way the device lock names it (hashed cookie), or null before the first sign-in set it. */
export async function deviceKeyHash(): Promise<string | null> {
  const key = await readDeviceKey();
  return key ? hashDeviceKey(key) : null;
}

/**
 * Sign out stops alerts to this browser. Call with the person's session, before it ends. The idle lock does not: a locked
 * phone must still ring when a complaint comes in. Signing in again saves the subscription again by itself.
 */
export async function forgetPushOnThisBrowser(supabase: Awaited<ReturnType<typeof createClient>>, profileId: string): Promise<void> {
  const hash = await deviceKeyHash();
  if (!hash) return;
  const { error } = await supabase.from('push_subscriptions').delete().eq('profile_id', profileId).eq('device_key_hash', hash);
  if (error) console.error('[push] forget', error.message);
}
