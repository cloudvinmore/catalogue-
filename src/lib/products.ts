import 'server-only';
import { createClient } from '@/lib/supabase/server';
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
  const { data } = await supabase.from('products_public').select('categories').limit(1000);
  const set = new Set<string>(['Office Chair', 'Dining Chair', 'Armless Chair', 'Lounge Chair', 'Tables', 'Sofa', 'Bed', 'Wardrobe']);
  for (const row of data ?? []) for (const c of (row.categories as string[]) ?? []) set.add(c);
  return [...set].sort((a, b) => a.localeCompare(b));
}

/** Batch-sign storage paths (1 request). Returns path → URL. */
export async function signImagePaths(paths: string[], expiresIn = 60 * 60): Promise<Record<string, string>> {
  const unique = [...new Set(paths.filter(Boolean))];
  if (unique.length === 0) return {};
  const supabase = await createClient();
  const { data } = await supabase.storage.from(PRODUCT_IMAGES_BUCKET).createSignedUrls(unique, expiresIn);
  const out: Record<string, string> = {};
  for (const item of data ?? []) if (item.path && item.signedUrl) out[item.path] = item.signedUrl;
  return out;
}

export function heroImagePath(variants: Pick<VariantRow, 'is_hero' | 'images'>[]): string | null {
  const hero = variants.find((v) => v.is_hero && v.images.length) ?? variants.find((v) => v.images.length);
  return hero?.images[0] ?? null;
}
