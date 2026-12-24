import 'server-only';
import { canApproveDealers } from '@/lib/auth/permissions';
import { parseBrand } from '@/lib/catalogue-shared';
import { assertPriceFree } from '@/lib/price-guard';
import { signThumbPaths } from '@/lib/products';
import { isOutOfStock, stockSummary } from '@/lib/specs';
import { createClient } from '@/lib/supabase/server';
import type { Brand } from '@/lib/types';

/*
 * What dealers have saved (059), through `list_wishlist_demand` with the person's own session. The database decides which firms
 * they see (owner and dealer approvers: all; a salesperson: their own) and returns no price column.
 */

export const DEMAND_PAGE = 50;
export const DEMAND_MAX = 200;

export type DemandProduct = {
  productId: string;
  name: string;
  code: string;
  brand: Brand;
  thumbUrl: string | null;
  hidden: boolean;
  outOfStock: boolean;
  /** How many firms in this person's scope saved it. */
  dealers: number;
};
export type DemandRow = DemandProduct & { firmId: string; firm: string; firmCode: string; savedAt: string };
export type Demand = {
  /** Saved designs in scope, one per firm and product, before any filter. */
  entries: number;
  matching: number;
  firms: { id: string; name: string; code: string }[];
  top: DemandProduct[];
  rows: DemandRow[];
};

type RawProduct = { product_id: string; name: string; sku_code: string; brand: string; hidden: boolean; availability: string | null; out_ids: unknown; variant_ids: string[]; hero_path: string | null; dealers: number };
type RawRow = RawProduct & { org_id: string; firm: string; firm_code: string; saved_at: string };
type Raw = { entries: number; matching: number; firms: Demand['firms']; top: RawProduct[]; rows: RawRow[] };

/**
 * Each firm's phone, for the Call and WhatsApp buttons, through `admin_list_dealers` with the person's own session: it
 * answers only the owner and dealer approvers (anyone else gets no buttons). Only the number leaves this function.
 */
export async function loadFirmPhones(profile: Parameters<typeof canApproveDealers>[0]): Promise<Record<string, string>> {
  if (!canApproveDealers(profile)) return {};
  const { data, error } = await (await createClient()).rpc('admin_list_dealers');
  if (error) {
    console.error('[demand] firm phones', error.code, error.message);
    return {};
  }
  const dealers = (data as { dealers?: { id: string; mobile: string | null }[] } | null)?.dealers ?? [];
  return Object.fromEntries(dealers.flatMap((d) => (d.mobile ? [[d.id, d.mobile]] : [])));
}

/** Null while migration 059 is not there. */
export async function loadDemand(opts: { firmId: string | null; search: string; limit: number }): Promise<Demand | null> {
  const { data, error } = await (await createClient()).rpc('list_wishlist_demand', {
    p_org_id: opts.firmId,
    p_search: opts.search || null,
    p_limit: opts.limit,
    p_offset: 0,
  });
  if (error) {
    if (['PGRST202', '42883', '42P01'].includes(error.code ?? '')) return null;
    throw new Error(error.message);
  }
  const raw = data as Raw;
  const urls = await signThumbPaths([...new Set([...raw.top, ...raw.rows].map((p) => p.hero_path).filter((p): p is string => !!p))]);
  const product = (p: RawProduct): DemandProduct => ({
    productId: p.product_id,
    name: p.name,
    code: p.sku_code,
    brand: parseBrand(p.brand) ?? 'GENERAL',
    thumbUrl: (p.hero_path && urls[p.hero_path]) || null,
    hidden: p.hidden,
    outOfStock: isOutOfStock(p.availability ?? undefined) || stockSummary({ availability: p.availability ?? undefined, out_of_stock_variants: p.out_ids }, p.variant_ids) === 'out_of_stock',
    dealers: p.dealers,
  });
  return assertPriceFree(
    {
      entries: raw.entries,
      matching: raw.matching,
      firms: raw.firms,
      top: raw.top.map(product),
      rows: raw.rows.map((r): DemandRow => ({ ...product(r), firmId: r.org_id, firm: r.firm, firmCode: r.firm_code, savedAt: r.saved_at })),
    },
    'wishlist demand',
  );
}
