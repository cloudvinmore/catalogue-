import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, assertPublicEnv } from '@/lib/env';

/**
 * Service-role client. BYPASSES RLS. Server-only.
 * Allowed uses: auth admin (create/ban/reset staff), employee lookup before login,
 * gst_cache, moving or deleting a reviewed staff request's portrait
 * (a manager has no write access to staff photos), and reading the switches of the people on the salesperson list
 * (`listSalesExecutives`: ids and names are all it returns), and the name and phone of the salesperson printed on a
 * quotation (`loadQuoteExtras`), and a B2B customer's dealer status and live invite expiry (`getCustomerDealerState`), and
 * the quote-frequency rank that orders "Needs angles" (`quoteRanks`: product ids of quotation lines only), and /api/mcp
 * (`src/lib/mcp/`: only the functions of 066, each given the caller's key hash, and links for the photos they returned).
 * Always authorize the caller first.
 */
export function createAdminClient() {
  assertPublicEnv();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set');
  return createClient(SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
