import 'server-only';
import { assertPriceFree } from '@/lib/price-guard';
import { createClient } from '@/lib/supabase/server';
import type { Brand } from '@/lib/types';
import { isOutOfStock, specPriceProblem, specRows } from '@/lib/specs';
import type { ProductLabel } from './product-labels';

/**
 * Sticker facts for a set of SKUs (colour SKU or product SKU), read ONLY from the price-free views with the user's session,
 * so any internal role (warehouse included) gets the same answer and no price column is ever selected.
 * A SKU that no longer resolves (discontinued colour) is simply missing: callers fall back to what they already show.
 */
export async function loadProductLabels(skus: (string | null | undefined)[]): Promise<Map<string, ProductLabel>> {
  const wanted = [...new Set(skus.filter((s): s is string => Boolean(s)).map((s) => s.toUpperCase()))].slice(0, 500);
  const out = new Map<string, ProductLabel>();
  if (!wanted.length) return out;

  const supabase = await createClient();
  const { data: variants } = await supabase.from('product_variants_public').select('variant_sku, color_name, product_id').in('variant_sku', wanted);
  const variantRows = (variants ?? []) as { variant_sku: string; color_name: string | null; product_id: string }[];
  const productIds = [...new Set(variantRows.map((v) => v.product_id))];
  const productSkus = wanted.filter((s) => !variantRows.some((v) => v.variant_sku === s));

  type P = { id: string; sku_code: string; name: string; brand: Brand; sub_brand: string | null; pieces_per_set: number | null };
  const cols = 'id, sku_code, name, brand, sub_brand, pieces_per_set';
  const [byId, bySku] = await Promise.all([
    productIds.length ? supabase.from('products_public').select(cols).in('id', productIds) : Promise.resolve({ data: [] }),
    productSkus.length ? supabase.from('products_public').select(cols).in('sku_code', productSkus) : Promise.resolve({ data: [] }),
  ]);
  const products = [...((byId.data ?? []) as P[]), ...((bySku.data ?? []) as P[])];
  const productById = new Map(products.map((p) => [p.id, p]));

  const label = (sku: string, p: P, color: string | null): ProductLabel => ({
    sku,
    name: p.name,
    brand: p.brand,
    subBrand: p.sub_brand,
    color,
    piecesPerSet: p.pieces_per_set,
  });
  for (const v of variantRows) {
    const p = productById.get(v.product_id);
    if (p) out.set(v.variant_sku, label(v.variant_sku, p, v.color_name));
  }
  for (const p of products) if (productSkus.includes(p.sku_code)) out.set(p.sku_code, label(p.sku_code, p, null));
  assertPriceFree([...out.values()], 'productLabels');
  return out;
}

/** Merges the view's facts over a fallback the page already has (name, colour), field by field. */
export function labelFor(sku: string, info: Map<string, ProductLabel>, fallback: { name?: string | null; color?: string | null }): ProductLabel {
  const hit = info.get(sku.toUpperCase());
  return {
    sku: sku.toUpperCase(),
    name: hit?.name ?? fallback.name ?? 'Product',
    brand: hit?.brand ?? null,
    subBrand: hit?.subBrand ?? null,
    color: hit?.color ?? fallback.color ?? null,
    piecesPerSet: hit?.piecesPerSet ?? null,
  };
}

/** Everything a tent card prints about one product. Facts only: never a price column, and no spec line that looks like a price. */
export type TentFacts = {
  productId: string;
  sku: string;
  name: string;
  brand: Brand;
  subBrand: string | null;
  colours: { name: string; hex: string | null }[];
  /** Up to three lines: frame material, dimensions, then MOQ (else availability). Empty ones are skipped. */
  specLines: { label: string; value: string }[];
};

/**
 * Tent-card facts by product id, from the price-free views only (`products_public` carries `specs`, no price).
 * A product that is not live (or no longer exists) is simply missing from the result.
 */
export async function loadTentFacts(productIds: string[]): Promise<TentFacts[]> {
  const ids = [...new Set(productIds)].slice(0, 200);
  if (!ids.length) return [];
  const supabase = await createClient();
  const [{ data: products }, { data: variants }] = await Promise.all([
    supabase.from('products_public').select('id, sku_code, name, brand, sub_brand, specs').in('id', ids),
    supabase.from('product_variants_public').select('product_id, color_name, color_hex').in('product_id', ids).order('color_name'),
  ]);
  type V = { product_id: string; color_name: string | null; color_hex: string | null };
  const coloursBy = new Map<string, TentFacts['colours']>();
  for (const v of (variants ?? []) as V[]) {
    if (!v.color_name) continue;
    const list = coloursBy.get(v.product_id) ?? [];
    list.push({ name: v.color_name, hex: v.color_hex });
    coloursBy.set(v.product_id, list);
  }
  const out: TentFacts[] = ((products ?? []) as { id: string; sku_code: string; name: string; brand: Brand; sub_brand: string | null; specs: Record<string, unknown> | null }[]).map((p) => {
    const rows = specRows(p.specs).filter((r) => !specPriceProblem(r.label, r.value));
    const pick = (key: string) => rows.find((r) => r.key === key);
    const lines = [pick('frame_material'), pick('dimensions'), pick('moq') ?? (isOutOfStock(pick('availability')?.value) ? null : pick('availability'))].filter((r): r is NonNullable<typeof r> => Boolean(r));
    return {
      productId: p.id,
      sku: p.sku_code.toUpperCase(),
      name: p.name,
      brand: p.brand,
      subBrand: p.sub_brand,
      colours: coloursBy.get(p.id) ?? [],
      specLines: lines.map((r) => ({ label: r.label, value: r.value })),
    };
  });
  assertPriceFree(out, 'tentFacts');
  return out;
}
