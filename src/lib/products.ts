import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { viaLocalProxy } from '@/lib/supabase/local-proxy';
import type { Brand, ProductRow, VariantRow } from '@/lib/types';
import { BRANDS } from '@/lib/types';
import { tidySearch } from '@/lib/search-normalize';

export const PRODUCT_IMAGES_BUCKET = 'product-images';

export type AdminProduct = ProductRow & { product_variants: VariantRow[] };

/** Strip characters that have meaning inside PostgREST filter strings (and a leading "#"); fancy dashes and extra spaces are tidied. */
export function sanitizeSearch(q: string | undefined): string {
  return tidySearch((q ?? '').replace(/[%_,()*\\:."'#]/g, ' ')).slice(0, 60);
}

/** Admin/sales only: base tables include prices. RLS returns nothing to other roles. */
export async function listAdminProducts({ q, brand }: { q?: string; brand?: string }) {
  const supabase = await createClient();
  let query = supabase
    .from('products')
    .select('*, product_variants(*)')
    .order('updated_at', { ascending: false })
    .limit(500);

  const term = sanitizeSearch(q);
  if (term) query = query.or(`name.ilike.%${term}%,sku_code.ilike.%${term.toUpperCase()}%`);
  if (brand && (BRANDS as readonly string[]).includes(brand)) query = query.eq('brand', brand as Brand);

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as AdminProduct[];
}

export async function getAdminProduct(id: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.from('products').select('*, product_variants(*)').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const product = data as AdminProduct;
  product.product_variants.sort((a, b) => Number(b.is_hero) - Number(a.is_hero) || a.variant_sku.localeCompare(b.variant_sku));
  return product;
}

export async function listCategories(): Promise<string[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc('catalogue_categories');
  const set = new Set<string>(['Office Chair', 'Dining Chair', 'Armless Chair', 'Lounge Chair', 'Tables', 'Sofa', 'Bed', 'Wardrobe']);
  for (const row of (data ?? []) as { category: string }[]) set.add(row.category);
  return [...set].sort((a, b) => a.localeCompare(b));
}

/*
 * Product photo URLs are signed for 6 h and reused for 5 h across requests, so the same
 * photo keeps the same URL and phones can serve it from their HTTP cache (objects are
 * uploaded with a 1-year Cache-Control). Product photos are visible to every internal
 * role, so sharing a signed URL between viewers grants nothing new. Claim photos (per-user
 * access) must NEVER go through this cache — use signPrivatePaths.
 */
const SIGN_TTL_S = 6 * 60 * 60;
const REUSE_MS = 5 * 60 * 60 * 1000;
const MAX_CACHED = 5000;
const signedCache = new Map<string, { url: string; until: number }>();

/** Batch-sign product photo paths (≤1 request, cached). Returns path → URL. */
export async function signImagePaths(paths: string[]): Promise<Record<string, string>> {
  const now = Date.now();
  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const p of new Set(paths.filter(Boolean))) {
    const hit = signedCache.get(p);
    if (hit && hit.until > now) out[p] = hit.url;
    else missing.push(p);
  }
  if (missing.length === 0) return out;

  const supabase = await createClient();
  const { data } = await supabase.storage.from(PRODUCT_IMAGES_BUCKET).createSignedUrls(missing, SIGN_TTL_S);
  if (signedCache.size > MAX_CACHED) signedCache.clear();
  for (const item of data ?? []) {
    if (item.path && item.signedUrl) {
      const url = viaLocalProxy(item.signedUrl);
      out[item.path] = url;
      signedCache.set(item.path, { url, until: now + REUSE_MS });
    }
  }
  return out;
}

/** Sign paths in a per-user private bucket (claim photos). Never cached across requests. */
export async function signPrivatePaths(bucket: string, paths: string[], expiresIn = 15 * 60): Promise<Record<string, string>> {
  const unique = [...new Set(paths.filter(Boolean))];
  if (unique.length === 0) return {};
  const supabase = await createClient();
  const { data } = await supabase.storage.from(bucket).createSignedUrls(unique, expiresIn);
  const out: Record<string, string> = {};
  for (const item of data ?? []) if (item.path && item.signedUrl) out[item.path] = viaLocalProxy(item.signedUrl);
  return out;
}

export type MediaProduct = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  sub_brand: string | null;
  categories: string[];
  description: string | null;
  specs: Record<string, unknown> | null;
  is_active: boolean;
  product_variants: Pick<VariantRow, 'id' | 'variant_sku' | 'color_name' | 'color_hex' | 'images' | 'is_hero' | 'is_active'>[];
  /** Present only when the viewer holds view_mrp / view_dp. Never pass these to a client component. */
  mrp_price?: number;
  dp_price?: number;
};

/**
 * Product list / one product for media-only editors: the price-free views, so only products shown in the catalogue.
 * Prices are added from the matching source only for the flags the viewer holds (zero-price and DP rules).
 */
export async function listMediaProducts(access: { view_mrp: boolean; view_dp: boolean }, { q, brand, id }: { q?: string; brand?: string; id?: string } = {}): Promise<MediaProduct[]> {
  const supabase = await createClient();
  let query = supabase
    .from('products_public')
    .select('id, sku_code, name, brand, sub_brand, categories, description, specs, is_active')
    .order('updated_at', { ascending: false })
    .limit(500);
  const term = sanitizeSearch(q);
  if (term) query = query.or(`name.ilike.%${term}%,sku_code.ilike.%${term.toUpperCase()}%`);
  if (brand && (BRANDS as readonly string[]).includes(brand)) query = query.eq('brand', brand as Brand);
  if (id) query = query.eq('id', id);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const products = (data ?? []) as Omit<MediaProduct, 'product_variants'>[];
  if (!products.length) return [];

  let variantQuery = supabase.from('product_variants_public').select('id, product_id, variant_sku, color_name, color_hex, images, is_hero, is_active').order('variant_sku').limit(10000);
  if (id) variantQuery = variantQuery.eq('product_id', id);
  const variants = await variantQuery;
  if (variants.error) throw new Error(variants.error.message);
  const byProduct = new Map<string, MediaProduct['product_variants']>();
  for (const { product_id, ...v } of (variants.data ?? []) as (MediaProduct['product_variants'][number] & { product_id: string })[]) {
    byProduct.set(product_id, [...(byProduct.get(product_id) ?? []), v]);
  }

  const ids = products.map((p) => p.id);
  const mrp = access.view_mrp ? await supabase.from('products_mrp').select('id, mrp_price').in('id', ids) : null;
  const dp = access.view_dp ? await supabase.from('products').select('id, dp_price').in('id', ids) : null;
  const mrpById = new Map((mrp?.data ?? []).map((r) => [r.id as string, Number(r.mrp_price)]));
  const dpById = new Map((dp?.data ?? []).map((r) => [r.id as string, Number(r.dp_price)]));

  return products.map((p) => ({
    ...p,
    product_variants: (byProduct.get(p.id) ?? []).sort((a, b) => Number(b.is_hero) - Number(a.is_hero) || a.variant_sku.localeCompare(b.variant_sku)),
    ...(mrpById.has(p.id) ? { mrp_price: mrpById.get(p.id) } : {}),
    ...(dpById.has(p.id) ? { dp_price: dpById.get(p.id) } : {}),
  }));
}

export function heroImagePath(variants: Pick<VariantRow, 'is_hero' | 'images'>[]): string | null {
  const hero = variants.find((v) => v.is_hero && v.images.length) ?? variants.find((v) => v.images.length);
  return hero?.images[0] ?? null;
}
