import 'server-only';
import { guardPricePayload, priceAccessFor } from '@/lib/price-guard';
import { signThumbPaths } from '@/lib/products';
import { createClient } from '@/lib/supabase/server';
import type { Brand, SessionProfile } from '@/lib/types';
import type { CatalogueIndex, IndexProduct, IndexVariant } from './catalogue-access';

type RawVariant = {
  id: string;
  variant_sku: string;
  color_name: string;
  color_hex?: string | null;
  price_delta?: number | string | null;
};

type RawProduct = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  categories?: string[] | null;
  availability?: string | null;
  hero_path?: string | null;
  mrp_price?: number | string | null;
  dp_price?: number | string | null;
  variants?: RawVariant[] | null;
};

type RawIndex = {
  can?: { mrp?: boolean; dp?: boolean };
  products?: RawProduct[];
};

export type AccessIndexResult =
  | { ok: true; data: CatalogueIndex }
  | { ok: false; error: { code?: string; message: string } };

/**
 * Loads every active published product for the per-dealer catalogue access picker through `admin_dealer_catalogue_index()`
 * with the caller's own session, signs each hero photo once through `signThumbPaths` / `signed-url-cache`, and enforces
 * strict key-level price gating via `guardPricePayload`.
 *
 * Price keys keep their database names (`mrp_price`, `dp_price`, `price_delta`) so the guard regex catches any unexpected leak.
 * `can` is guarded separately against `priceAccessFor` because its flag names (`mrp`, `dp`) intentionally match the regex.
 */
export async function loadCatalogueAccessIndex(profile: Pick<SessionProfile, 'permissions'>): Promise<AccessIndexResult> {
  const { data, error } = await (await createClient()).rpc('admin_dealer_catalogue_index');
  if (error) return { ok: false, error: { code: error.code, message: error.message } };

  const raw = (data ?? {}) as RawIndex;
  const rawProducts = Array.isArray(raw.products) ? raw.products : [];
  const heroPaths = [...new Set(rawProducts.map((p) => p.hero_path).filter((p): p is string => typeof p === 'string' && p.length > 0))];
  const urls = heroPaths.length ? await signThumbPaths(heroPaths).catch(() => ({}) as Record<string, string>) : {};

  const products: IndexProduct[] = rawProducts.map((p) => {
    const variants: IndexVariant[] = (Array.isArray(p.variants) ? p.variants : []).map((v) => {
      const out: IndexVariant = {
        id: v.id,
        variant_sku: v.variant_sku,
        color_name: v.color_name,
      };
      if (typeof v.color_hex === 'string' && v.color_hex) out.color_hex = v.color_hex;
      // Preserve any returned price key (never assign undefined) so guardPricePayload fails closed on a leak.
      if (v.price_delta !== undefined && v.price_delta !== null) out.price_delta = Number(v.price_delta);
      return out;
    });

    const out: IndexProduct = {
      id: p.id,
      sku_code: p.sku_code,
      name: p.name,
      brand: p.brand,
      categories: Array.isArray(p.categories) ? p.categories.filter((c): c is string => typeof c === 'string') : [],
      heroUrl: p.hero_path ? (urls[p.hero_path] ?? null) : null,
      variants,
    };
    if (typeof p.availability === 'string' && p.availability) out.availability = p.availability;
    if (p.mrp_price !== undefined && p.mrp_price !== null) out.mrp_price = Number(p.mrp_price);
    if (p.dp_price !== undefined && p.dp_price !== null) out.dp_price = Number(p.dp_price);
    return out;
  });

  const access = priceAccessFor(profile);
  const guardedProducts = guardPricePayload(products, access, 'catalogue access index');
  const can = {
    mrp: Boolean(raw.can?.mrp) && (access === 'mrp' || access === 'dp'),
    dp: Boolean(raw.can?.dp) && access === 'dp',
  };
  return { ok: true, data: { can, products: guardedProducts } };
}
