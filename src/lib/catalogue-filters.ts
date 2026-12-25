import 'server-only';

import type { ColourOption } from '@/lib/catalogue-shared';
import { noteRpcFallback } from '@/lib/rpc-fallback';
import type { createClient } from '@/lib/supabase/server';

type Client = Awaited<ReturnType<typeof createClient>>;

/**
 * Colour and stock filters shared by the staff catalogue (`products_public` / `product_variants_public`, price-free views for every
 * role) and the dealer catalogue (`dealer_products` / `dealer_variants`, the dealer's own rules). Only names, colours, ids and
 * availability are read here: never a price column.
 */
export type CatalogueTables = { products: 'products_public' | 'dealer_products'; variants: 'product_variants_public' | 'dealer_variants' };

/** No product has this id: a colour nobody carries filters the list to nothing instead of being ignored. */
export const NO_PRODUCT = '00000000-0000-0000-0000-000000000000';

/** `specs.availability` that marks the whole product out of stock (`OUT_OF_STOCK` in specs.ts), as a containment filter value. */
export const OUT_OF_STOCK_SPECS = JSON.stringify({ availability: 'Out of stock' });

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const colourKey = (name: string) => name.replace(/\s+/g, ' ').trim().toLowerCase();

/** Products (ids) that have a colour of this name, any case. */
export async function colourProductIds(supabase: Client, variants: CatalogueTables['variants'], colour: string): Promise<string[]> {
  const { data, error } = await supabase.from(variants).select('product_id').ilike('color_name', escapeLike(colour)).limit(2000);
  if (error) throw new Error(error.message);
  return [...new Set(((data ?? []) as { product_id: string }[]).map((r) => r.product_id))];
}

/**
 * The colours on offer for a brand / category scope, most products first: names grouped without regard to case or spacing, shown
 * as most products spell them, with that spelling's swatch. Uses the `062` SECURITY INVOKER RPC (single SQL aggregation, no
 * 1,000-row PostgREST truncation) and the table scan whenever that gives no answer, so the filter never vanishes over one failed call.
 */
export async function listColourOptions(supabase: Client, tables: CatalogueTables, scope: { brands?: readonly string[]; category?: string; promo?: boolean }): Promise<ColourOption[]> {
  const rpcRes =
    tables.products === 'dealer_products'
      ? scope.promo
        ? await supabase.rpc('dealer_promo_colours', { p_category: scope.category ?? null })
        : await supabase.rpc('dealer_catalogue_colours', {
            p_brand: scope.brands?.length === 1 ? scope.brands[0] : null,
            p_category: scope.category ?? null,
          })
      : scope.promo
        ? await supabase.rpc('promo_catalogue_colours', { p_category: scope.category ?? null })
        : await supabase.rpc('catalogue_colours', {
            p_brands: scope.brands?.length ? [...scope.brands] : null,
            p_category: scope.category ?? null,
          });
  if (!rpcRes.error && Array.isArray(rpcRes.data)) {
    return (rpcRes.data as { name: string; hex: string | null; products: number | string }[]).map((r) => ({
      name: r.name,
      hex: r.hex ?? null,
      products: Number(r.products),
    }));
  }
  noteRpcFallback('catalogue colours', rpcRes.error);

  let products = supabase.from(tables.products).select('id');
  if (scope.promo) products = products.eq('is_promo', true);
  else {
    products = products.eq('is_promo', false);
    if (scope.brands) products = products.in('brand', [...scope.brands]);
  }
  if (scope.category) products = products.contains('categories', [scope.category]);
  const [{ data: ids, error: idError }, { data: rows, error: rowError }] = await Promise.all([
    products.limit(5000),
    supabase.from(tables.variants).select('product_id, color_name, color_hex').limit(10000),
  ]);
  if (idError || rowError) {
    console.error('[catalogue] colour filter', (idError ?? rowError)!.message);
    return [];
  }
  const inScope = new Set(((ids ?? []) as { id: string }[]).map((r) => r.id));
  const groups = new Map<string, { products: Set<string>; spellings: Map<string, { n: number; hex: string | null }> }>();
  for (const r of (rows ?? []) as { product_id: string; color_name: string | null; color_hex: string | null }[]) {
    if (!r.color_name || !inScope.has(r.product_id)) continue;
    const key = colourKey(r.color_name);
    if (!key) continue;
    const g = groups.get(key) ?? { products: new Set<string>(), spellings: new Map() };
    g.products.add(r.product_id);
    const name = r.color_name.replace(/\s+/g, ' ').trim();
    const seen = g.spellings.get(name) ?? { n: 0, hex: r.color_hex };
    seen.n += 1;
    seen.hex ??= r.color_hex;
    g.spellings.set(name, seen);
    groups.set(key, g);
  }
  return [...groups.values()]
    .map((g) => {
      const [name, best] = [...g.spellings.entries()].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]))[0];
      return { name, hex: best.hex, products: g.products.size };
    })
    .sort((a, b) => b.products - a.products || a.name.localeCompare(b.name));
}
