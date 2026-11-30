import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { viaLocalProxy } from '@/lib/supabase/local-proxy';
import type { Brand, ProductRow, VariantRow } from '@/lib/types';
import { BRANDS } from '@/lib/types';

export const PRODUCT_IMAGES_BUCKET = 'product-images';

export type AdminProduct = ProductRow & { product_variants: VariantRow[] };

/** Strip characters that have meaning inside PostgREST filter strings. */
export function sanitizeSearch(q: string | undefined): string {
  return (q ?? '').replace(/[%_,()*\\:."']/g, ' ').trim().slice(0, 60);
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

export function heroImagePath(variants: Pick<VariantRow, 'is_hero' | 'images'>[]): string | null {
  const hero = variants.find((v) => v.is_hero && v.images.length) ?? variants.find((v) => v.images.length);
  return hero?.images[0] ?? null;
}
