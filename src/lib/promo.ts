import 'server-only';
import { cache } from 'react';
import { brandsForView, type BrandView } from '@/lib/catalogue-shared';
import { createClient } from '@/lib/supabase/server';
import type { Brand } from '@/lib/types';
import { PROMO_CATALOGUE_CACHE_TAG, sharedSetting } from '@/lib/global-cache';
import {
  PROMO_SETTING_KEY,
  isPromoLiveForStaff,
  normalizePromoSettings,
  promoVariantStock,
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

type PromoTotals = { count: number; pieces: number };
export type PromoCatalogueState = PromoTotals & { settings: PromoSettings; live: boolean; byBrand: Partial<Record<Brand, PromoTotals>> };

/** Models and pieces on promotion in one collection, so a Wonderwud figure never stands inside VESLA. */
export function promoTotalsFor(state: PromoCatalogueState, view: BrandView): PromoTotals {
  return brandsForView(view).reduce<PromoTotals>((sum, b) => ({ count: sum.count + (state.byBrand[b]?.count ?? 0), pieces: sum.pieces + (state.byBrand[b]?.pieces ?? 0) }), { count: 0, pieces: 0 });
}

/** Staff-side availability summary: settings, whether campaign is currently live, published promo models & pieces remaining (whole and per brand). */
export const getPromoCatalogueState = cache(
  async (): Promise<PromoCatalogueState> => {
    const supabase = await createClient();
    const [settings, promoProds] = await Promise.all([
      getPromoSettings(),
      supabase.from('products_public').select('id, brand').eq('is_promo', true).limit(2000),
    ]);
    // Gracefully fall back if migration 068 has not been pasted yet (42703 / PGRST204).
    const prodRows = promoProds.error ? [] : ((promoProds.data ?? []) as { id: string; brand: Brand }[]);
    const count = prodRows.length;
    let pieces = 0;
    const byBrand: PromoCatalogueState['byBrand'] = {};
    const brandOf = new Map(prodRows.map((p) => [p.id, p.brand]));
    for (const p of prodRows) (byBrand[p.brand] ??= { count: 0, pieces: 0 }).count += 1;
    if (count > 0) {
      const ids = prodRows.map((p) => p.id);
      const { data: vRows } = await supabase
        .from('product_variants_public')
        .select('product_id, promo_stock')
        .in('product_id', ids)
        .limit(10000);
      for (const v of (vRows ?? []) as { product_id: string; promo_stock?: number | null }[]) {
        const left = promoVariantStock(v.promo_stock);
        pieces += left;
        const own = byBrand[brandOf.get(v.product_id)!];
        if (own) own.pieces += left;
      }
    }
    const live = isPromoLiveForStaff(settings);
    return { settings, live, count, pieces, byBrand };
  },
);

/**
 * Staff-only per-variant piece counts currently sitting in open `DRAFT` quotations (price-free).
 * Calls `public.promo_in_draft_counts` (internal staff only; returns empty map gracefully before 068 is applied).
 * NEVER call for dealer routes or Present mode.
 */
export async function getPromoInDraftCounts(productId?: string): Promise<Map<string, number>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('promo_in_draft_counts', {
    p_product_id: productId ?? null,
  });
  const out = new Map<string, number>();
  if (error || !Array.isArray(data)) return out;
  for (const row of data as { variant_id?: string; in_draft_qty?: number | string }[]) {
    if (!row.variant_id) continue;
    const qty = Math.max(0, Math.floor(Number(row.in_draft_qty ?? 0)));
    if (qty > 0) out.set(row.variant_id, qty);
  }
  return out;
}

/** Recent promo stock ledger entries (Owner & manage_products managers ONLY — enforced by Postgres RPC). */
export async function loadPromoLedger(limit = 50, productId?: string): Promise<PromoLedgerEntry[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('admin_promo_ledger', {
    p_limit: limit,
    p_product_id: productId ?? null,
  });
  if (error) throw new Error(error.message);
  return (Array.isArray(data) ? data : []) as PromoLedgerEntry[];
}
