import 'server-only';
import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';
import { PROMO_CATALOGUE_CACHE_TAG, sharedSetting } from '@/lib/global-cache';
import {
  PROMO_SETTING_KEY,
  isPromoLiveForStaff,
  normalizePromoSettings,
  type PromoLedgerEntry,
  type PromoSettings,
} from '@/lib/promo-shared';

/** Reads `app_settings.promo_catalogue` (cached 5 min across requests; invalidated on update). Safe for any internal role. */
export const getPromoSettings = cache(async (): Promise<PromoSettings> => {
  const supabase = await createClient();
  const raw = await sharedSetting(PROMO_SETTING_KEY, PROMO_CATALOGUE_CACHE_TAG, () =>
    supabase.from('app_settings').select('value').eq('key', PROMO_SETTING_KEY).maybeSingle(),
  );
  return normalizePromoSettings(raw);
});

/** Staff-side availability summary: settings, whether campaign is currently live, and how many published promo models exist. */
export const getPromoCatalogueState = cache(async (): Promise<{ settings: PromoSettings; live: boolean; count: number }> => {
  const supabase = await createClient();
  const [settings, countRes] = await Promise.all([
    getPromoSettings(),
    supabase.from('products_public').select('id', { count: 'exact', head: true }).eq('is_promo', true),
  ]);
  // Gracefully fall back if migration 068 has not been pasted yet (42703 / PGRST204).
  const count = countRes.error ? 0 : (countRes.count ?? 0);
  const live = isPromoLiveForStaff(settings);
  return { settings, live, count };
});

/** Recent promo stock ledger entries (Owner & manage_products ONLY — enforced by Postgres RPC). */
export async function loadPromoLedger(limit = 50, productId?: string): Promise<PromoLedgerEntry[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('admin_promo_ledger', {
    p_limit: limit,
    p_product_id: productId ?? null,
  });
  if (error) throw new Error(error.message);
  return (Array.isArray(data) ? data : []) as PromoLedgerEntry[];
}
