import { preconnect } from 'react-dom';
import { SUPABASE_URL } from '@/lib/env';
import { isLocalSupabaseUrl } from '@/lib/supabase/local-proxy';

/**
 * Opens the connection to the photo server while the page is still arriving, so the first photo does not wait for it. Call it from
 * the two signed-in layouts only: the public ID card must not name the app's servers in its head.
 */
export function preconnectPhotoHost(): void {
  if (!SUPABASE_URL || isLocalSupabaseUrl()) return;
  try {
    preconnect(new URL(SUPABASE_URL).origin);
  } catch {
    /* a wrong address in the settings: photos fail visibly on their own */
  }
}
