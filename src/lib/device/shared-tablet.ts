import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { parseDeviceKey } from './device-cookie';

/**
 * Is this browser a live shared showroom tablet? A shared tablet never shows, installs or signs in at the owner door.
 * The device cookie is only a random key, so the kind is read from `staff_devices` by its hash: that covers tablets paired
 * long ago, and a removed tablet stops counting at once. Edge-safe, because middleware asks this on the owner door and its
 * manifest only. null = could not tell (each caller decides which way to fail).
 */
export async function sharedTabletState(cookieValue: string | null | undefined): Promise<boolean | null> {
  const key = parseDeviceKey(cookieValue);
  if (!key) return false;
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join(''); // = hashDeviceKey
    const { data, error } = await createAdminClient().from('staff_devices').select('id').eq('key_hash', hash).eq('kind', 'shared').is('revoked_at', null).limit(1);
    if (error) throw new Error(error.message);
    return data.length > 0;
  } catch (e) {
    console.error('[device] shared-tablet check failed', e);
    return null;
  }
}
