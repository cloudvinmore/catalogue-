import 'server-only';
import { after } from 'next/server';
import { createClient as createTokenClient } from '@supabase/supabase-js';
import { canAccess } from '@/lib/auth/permissions';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/env';
import { createClient } from '@/lib/supabase/server';
import type { ActiveCustomer } from '@/lib/customer-shared';
import type { SessionProfile } from '@/lib/types';

/*
 * Append-only record of dealer-price use (migration 026). It is written after the response has gone, so it never delays a
 * page, and a failed write never breaks one. log_price_audit records the caller from their own token, ignores the owner and
 * anyone without view_dp, and keeps one row per action and product in five minutes.
 */
export async function logPriceAudit(
  profile: SessionProfile,
  action: 'SWITCH_B2B_MODE' | 'VIEW_DP_PRODUCT',
  details: { customer: ActiveCustomer | null; product?: { id: string; sku: string } },
): Promise<void> {
  if (profile.role === 'super_admin' || !canAccess(profile, 'view_dp')) return;
  try {
    // Cookies cannot be read inside after() during a page render, so the caller's token is taken now.
    const supabase = await createClient();
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    after(async () => {
      const client = createTokenClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { customer, product } = details;
      const { error } = await client.rpc('log_price_audit', {
        p_action: action,
        p_customer_id: customer?.customerId ?? null,
        p_customer_name: customer ? customer.business_name || customer.full_name : null,
        p_product_id: product?.id ?? null,
        p_product_sku: product?.sku ?? null,
      });
      if (error) console.error('[price-audit]', error.code, error.message);
    });
  } catch (e) {
    console.error('[price-audit]', e);
  }
}
