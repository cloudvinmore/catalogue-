import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, assertPublicEnv } from '@/lib/env';

/**
 * Service-role client. BYPASSES RLS. Server-only.
 * Allowed uses: auth admin (create/ban/reset staff), employee lookup before login,
 * gst_cache, payment webhooks, and moving or deleting a reviewed staff request's portrait
 * (a manager has no write access to staff photos). Always authorize the caller first.
 */
export function createAdminClient() {
  assertPublicEnv();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set');
  return createClient(SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
