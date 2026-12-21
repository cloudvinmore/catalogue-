import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { assertPriceFree } from '@/lib/price-guard';
import { signImagePaths } from '@/lib/products';
import { LOOKBOOK_MAX_PRODUCTS, type LookbookCustomerPrefill, type LookbookProduct } from '@/lib/lookbook-shared';
import { INTERNAL_SPEC_KEYS } from '@/lib/specs';
import type { Brand } from '@/lib/types';

type RawRow = Record<string, unknown>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CURRENCY_TEXT_RE = /₹|\b(rs|inr)\.?\s*\d/i;

export function dedupeUuids(rawIds: string[]): string[] {
  const out: string[] = [];
  for (const id of rawIds) {
    const clean = id.trim();
    if (UUID_RE.test(clean) && !out.includes(clean)) {
      out.push(clean);
      if (out.length >= LOOKBOOK_MAX_PRODUCTS) break;
    }
  }
  return out;
}

export function sanitizeSpecs(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (INTERNAL_SPEC_KEYS.has(k)) continue;
    const text = String(v ?? '').trim();
    if (!text) continue;
    if (/(^|_)(price|prices|mrp|dp|cost|rate|rates|discount)(_|$)/i.test(k)) continue;
    if (CURRENCY_TEXT_RE.test(text)) continue;
    out[k] = text;
  }
  return out;
}

async function hydratePublicProducts(productRows: RawRow[], orderedIds?: string[]): Promise<LookbookProduct[]> {
  if (!productRows.length) return [];
  const supabase = await createClient();
  const ids = productRows.map((r) => String(r.id));

  const { data: variantRows } = await supabase
    .from('product_variants_public')
    .select('product_id, variant_sku, color_name, color_hex, images, is_hero')
    .in('product_id', ids)
    .order('is_hero', { ascending: false })
    .order('variant_sku');

  const byProduct = new Map<string, { color_name: string; color_hex: string | null; images: string[]; is_hero: boolean }[]>();
  for (const v of (variantRows ?? []) as { product_id: string; color_name: string; color_hex: string | null; images: string[]; is_hero: boolean }[]) {
    const list = byProduct.get(v.product_id) ?? [];
    list.push(v);
    byProduct.set(v.product_id, list);
  }

  const heroPath = (id: string): string | null => {
    const vs = byProduct.get(id) ?? [];
    return (vs.find((v) => v.is_hero && v.images.length) ?? vs.find((v) => v.images.length))?.images[0] ?? null;
  };

  const rowMap = new Map(productRows.map((r) => [String(r.id), r]));
  const ordered = orderedIds ? orderedIds.map((id) => rowMap.get(id)).filter((r): r is RawRow => Boolean(r)) : productRows;

  const paths = ordered.map((r) => heroPath(String(r.id))).filter((p): p is string => Boolean(p));
  const urls = paths.length ? await signImagePaths(paths).catch(() => ({} as Record<string, string>)) : {};

  return assertPriceFree(
    ordered.map((r): LookbookProduct => {
      const id = String(r.id);
      const hero = heroPath(id);
      const rawDesc = typeof r.description === 'string' ? r.description.trim() : '';
      const safeDesc = rawDesc && !CURRENCY_TEXT_RE.test(rawDesc) ? rawDesc : null;
      return {
        id,
        sku_code: String(r.sku_code ?? ''),
        name: String(r.name ?? ''),
        brand: String(r.brand ?? 'GENERAL') as Brand,
        sub_brand: typeof r.sub_brand === 'string' && r.sub_brand ? r.sub_brand : null,
        categories: Array.isArray(r.categories) ? (r.categories as unknown[]).map((c) => String(c)).filter(Boolean) : [],
        description: safeDesc,
        pieces_per_set: Math.max(1, Number(r.pieces_per_set ?? 1)),
        heroUrl: hero ? (urls[hero] ?? null) : null,
        swatches: (byProduct.get(id) ?? []).map((v) => ({ name: v.color_name, hex: v.color_hex })),
        specs: sanitizeSpecs(r.specs),
      };
    }),
    'lookbookProducts',
  );
}

/**
 * Loads up to 12 curated products strictly from price-free public views (`products_public` + `product_variants_public`),
 * preserving requested order and passing `assertPriceFree` before leaving.
 */
export async function loadLookbookProducts(rawIds: string[], brands?: Brand[]): Promise<LookbookProduct[]> {
  const ids = dedupeUuids(rawIds);
  if (!ids.length) return [];
  const supabase = await createClient();
  let query = supabase
    .from('products_public')
    .select('id, sku_code, name, brand, sub_brand, categories, description, specs, pieces_per_set')
    .in('id', ids);
  if (brands) query = query.in('brand', brands); // a locked screen (open visit, Present mode) never prints another brand
  const { data } = await query;

  return hydratePublicProducts((data ?? []) as RawRow[], ids);
}

/** Quick recent public products for easy 1-tap shortlist building (strictly price-free). */
export async function loadRecentPublicProducts(limit = 8, brands?: Brand[]): Promise<LookbookProduct[]> {
  const supabase = await createClient();
  let query = supabase
    .from('products_public')
    .select('id, sku_code, name, brand, sub_brand, categories, description, specs, pieces_per_set')
    .order('updated_at', { ascending: false })
    .order('name')
    .limit(limit);
  if (brands) query = query.in('brand', brands);
  const { data } = await query;

  return hydratePublicProducts((data ?? []) as RawRow[]);
}

/**
 * Pre-fills customer name, WhatsApp contact, and up to 12 interested / draft product IDs (NEVER any order totals or prices)
 * from `customers`, `customer_visits.interested_product_ids`, and open draft/quote `order_items.product_id`.
 */
export async function loadCustomerLookbookContext(
  customerId: string,
  opts: { canManageCustomers: boolean; canWorkOrders: boolean },
): Promise<{ customer: LookbookCustomerPrefill; products: LookbookProduct[] } | null> {
  if (!opts.canManageCustomers || !UUID_RE.test(customerId)) return null;
  const supabase = await createClient();

  const { data: customer } = await supabase
    .from('customers')
    .select('id, full_name, business_name, whatsapp_number, mobile_number')
    .eq('id', customerId)
    .maybeSingle();
  if (!customer) return null;

  const [{ data: visits }, { data: orders }] = await Promise.all([
    supabase
      .from('customer_visits')
      .select('interested_product_ids')
      .eq('customer_id', customerId)
      .order('visited_at', { ascending: false })
      .limit(15),
    opts.canWorkOrders
      ? supabase
          .from('orders_quotes')
          .select('id')
          .eq('customer_id', customerId)
          .neq('status', 'CANCELLED')
          .order('updated_at', { ascending: false })
          .limit(5)
      : Promise.resolve({ data: [] as { id: string }[] }),
  ]);

  const collectedIds: string[] = [];
  for (const v of (visits ?? []) as { interested_product_ids?: string[] | null }[]) {
    for (const pid of v.interested_product_ids ?? []) {
      if (UUID_RE.test(pid) && !collectedIds.includes(pid)) collectedIds.push(pid);
    }
  }

  const orderIds = ((orders ?? []) as { id: string }[]).map((o) => o.id);
  if (orderIds.length && collectedIds.length < LOOKBOOK_MAX_PRODUCTS) {
    const { data: items } = await supabase
      .from('order_items')
      .select('product_id')
      .in('order_id', orderIds)
      .order('created_at', { ascending: false })
      .limit(40);
    for (const it of (items ?? []) as { product_id: string | null }[]) {
      if (it.product_id && UUID_RE.test(it.product_id) && !collectedIds.includes(it.product_id)) {
        collectedIds.push(it.product_id);
      }
    }
  }

  const products = collectedIds.length ? await loadLookbookProducts(collectedIds) : [];
  return assertPriceFree(
    {
      customer: {
        id: String(customer.id),
        displayName: (customer.business_name as string | null) || String(customer.full_name ?? ''),
        whatsapp: (customer.whatsapp_number as string | null) || (customer.mobile_number as string | null) || null,
      },
      products,
    },
    'customerLookbookContext',
  );
}
