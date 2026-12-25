import 'server-only';
import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';
import { viaLocalProxy } from '@/lib/supabase/local-proxy';
import { signMediaPaths } from '@/lib/storage-urls';
import type { Brand, ProductRow, VariantRow } from '@/lib/types';
import { tidySearch } from '@/lib/search-normalize';
import { specRows } from '@/lib/specs';
import type { PublishStatus } from '@/lib/publish';

export const PRODUCT_IMAGES_BUCKET = 'product-images' as const;

export type AdminProduct = ProductRow & { product_variants: VariantRow[] };

/** Strip characters that have meaning inside PostgREST filter strings (and a leading "#"); fancy dashes and extra spaces are tidied. */
export function sanitizeSearch(q: string | undefined): string {
  return tidySearch((q ?? '').replace(/[%_,()*\\:."'#]/g, ' ')).slice(0, 60);
}

export type AdminProductListRow = Pick<
  ProductRow,
  'id' | 'sku_code' | 'name' | 'brand' | 'sub_brand' | 'categories' | 'publish_status' | 'is_active' | 'mrp_price' | 'dp_price'
> & {
  is_promo: boolean;
  promo_display_floor: boolean;
  availability: string | null;
  out_of_stock_variants: unknown;
  product_variants: (Pick<VariantRow, 'id' | 'variant_sku' | 'color_name' | 'color_hex' | 'images' | 'is_hero' | 'is_active' | 'price_delta'> & {
    promo_stock?: number | null;
  })[];
};

/** Admin/sales only: base tables include prices. Explicit list columns only (no descriptions/specs blobs). RLS returns nothing to other roles. */
export async function listAdminProducts(): Promise<AdminProductListRow[]> {
  const supabase = await createClient();
  let res = await supabase
    .from('products')
    .select(
      'id, sku_code, name, brand, sub_brand, categories, publish_status, is_active, mrp_price, dp_price, is_promo, promo_display_floor, availability:specs->>availability, availability_typed:specs->>Availability, availability_caps:specs->>AVAILABILITY, out_of_stock_variants:specs->out_of_stock_variants, product_variants(id, variant_sku, color_name, color_hex, images, is_hero, is_active, price_delta, promo_stock)',
    )
    .order('updated_at', { ascending: false })
    .limit(500);
  // Pre-068 fallback before the migration has been applied on Cloud.
  if (res.error && ['PGRST204', '42703'].includes(res.error.code ?? '')) {
    res = (await supabase
      .from('products')
      .select(
        'id, sku_code, name, brand, sub_brand, categories, publish_status, is_active, mrp_price, dp_price, availability:specs->>availability, availability_typed:specs->>Availability, availability_caps:specs->>AVAILABILITY, out_of_stock_variants:specs->out_of_stock_variants, product_variants(id, variant_sku, color_name, color_hex, images, is_hero, is_active, price_delta)',
      )
      .order('updated_at', { ascending: false })
      .limit(500)) as typeof res;
  }
  const { data, error } = res;
  if (error) throw new Error(error.message);
  // An older product may hold its stock line under the name as it was typed (specRows reads those too): without it, a product that
  // is out of stock would be listed as in stock.
  type Raw = Omit<AdminProductListRow, 'is_promo' | 'promo_display_floor'> & {
    is_promo?: boolean;
    promo_display_floor?: boolean;
    availability_typed: string | null;
    availability_caps: string | null;
  };
  return ((data ?? []) as unknown as Raw[]).map(({ availability_typed, availability_caps, is_promo, promo_display_floor, ...p }) => ({
    ...p,
    is_promo: Boolean(is_promo),
    promo_display_floor: promo_display_floor !== false,
    availability: [p.availability, availability_typed, availability_caps].map((v) => v?.trim()).find(Boolean) ?? null,
  }));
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

/** Batch-sign product photo paths (at most one request, shared and cached: see signed-url-cache.ts). */
export function signImagePaths(paths: string[]): Promise<Record<string, string>> {
  return signMediaPaths(PRODUCT_IMAGES_BUCKET, paths);
}

/** The same photos for list tiles and thumbnails: smaller files once SUPABASE_IMAGE_TRANSFORMS is on, the ordinary link until then. */
export function signThumbPaths(paths: string[]): Promise<Record<string, string>> {
  return signMediaPaths(PRODUCT_IMAGES_BUCKET, paths, { preset: 'thumb' });
}

/** Sign paths of private documents (visiting cards). Never cached across requests; everything else: signMediaPaths. */
export async function signPrivatePaths(bucket: string, paths: string[], expiresIn = 15 * 60): Promise<Record<string, string>> {
  const unique = [...new Set(paths.filter(Boolean))];
  if (unique.length === 0) return {};
  const supabase = await createClient();
  const { data } = await supabase.storage.from(bucket).createSignedUrls(unique, expiresIn);
  const out: Record<string, string> = {};
  for (const item of data ?? []) if (item.path && item.signedUrl) out[item.path] = viaLocalProxy(item.signedUrl);
  return out;
}

/** One row of list_products_for_media (018): price-free, waiting and hidden products included. */
export type MediaListItem = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  categories: string[];
  publish_status: PublishStatus;
  is_active: boolean;
  review_note: string | null;
  submitted_by: string | null;
  submitted_by_name: string | null;
  colours: number;
  photos: number;
  hero_path: string | null;
  updated_at: string;
  /** "Needs details" tab only: what this live product still lacks (listMissingDetails). */
  missing?: string[];
};

/** get_product_for_media (018): one product and its colours without a single price. */
export type MediaProduct = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  sub_brand: string | null;
  categories: string[];
  description: string | null;
  specs: Record<string, unknown> | null;
  publish_status: PublishStatus;
  is_active: boolean;
  review_note: string | null;
  submitted_by: string | null;
  /** Search words and pieces per set (036; absent until that migration is applied). */
  tags?: string[];
  pieces_per_set?: number;
  variants: Pick<VariantRow, 'id' | 'variant_sku' | 'color_name' | 'color_hex' | 'images' | 'is_hero' | 'is_active'>[];
};

/**
 * Products for people who do media work (manage_media; manage_products and the owner included). The database function checks
 * that and returns no price column at all, so nothing here can leak one.
 */
const readMediaList = cache(async (pendingOnly: boolean): Promise<MediaListItem[]> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('list_products_for_media', { p_pending_only: pendingOnly });
  if (error) throw new Error(error.message);
  return (data ?? []) as MediaListItem[];
});

/** One read per render: the Pending badge and the queue below it use the same rows. */
export function listProductsForMedia({ pendingOnly = false }: { pendingOnly?: boolean } = {}): Promise<MediaListItem[]> {
  return readMediaList(pendingOnly);
}

export type PublicVariant = Pick<VariantRow, 'id' | 'variant_sku' | 'color_name' | 'color_hex' | 'images' | 'is_hero'> & { product_id: string };

/**
 * Every colour on sale of every live product, from the price-free view. PostgREST answers at most 1000 rows at a time, so a
 * large catalogue is read in pages.
 */
export async function listPublicVariants(): Promise<PublicVariant[]> {
  const supabase = await createClient();
  const all: PublicVariant[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('product_variants_public')
      .select('id, product_id, variant_sku, color_name, color_hex, images, is_hero')
      .order('variant_sku')
      .order('id')
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    all.push(...((data ?? []) as PublicVariant[]));
    if ((data?.length ?? 0) < 1000) return all;
  }
}

/**
 * Live products still missing something a buyer asks for: a photo on every colour, MOQ, packing, availability. Product id ->
 * what is missing. Reads only the price-free views, so it is safe for Graphics. Takes the client so the badge can run it inside
 * a cached read, where cookies() cannot be called.
 */
export async function readMissingDetails(supabase: Awaited<ReturnType<typeof createClient>>): Promise<Map<string, string[]>> {
  const products: { id: string; specs: Record<string, unknown> | null }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('products_public').select('id, specs').order('id').range(from, from + 999);
    if (error) throw new Error(error.message);
    products.push(...((data ?? []) as typeof products));
    if ((data?.length ?? 0) < 1000) break;
  }
  // Whose colours have no photo at all. Two columns: the names and codes listPublicVariants reads are not needed here.
  const noPhoto = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('product_variants_public').select('product_id, images').order('id').range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const v of (data ?? []) as { product_id: string; images: string[] | null }[]) if (!v.images?.length) noPhoto.add(v.product_id);
    if ((data?.length ?? 0) < 1000) break;
  }

  // Numbers from migration 057 count as recorded. Before that SQL is pasted the view does not exist: nothing is counted.
  const numeric = new Map<string, { moq_qty: number | null; pack_qty: number | null }>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('product_extras_public').select('product_id, moq_qty, pack_qty').order('product_id').range(from, from + 999);
    if (error) break;
    for (const e of (data ?? []) as { product_id: string; moq_qty: number | null; pack_qty: number | null }[]) numeric.set(e.product_id, e);
    if ((data?.length ?? 0) < 1000) break;
  }

  const missing = new Map<string, string[]>();
  for (const p of products) {
    const recorded = new Set(specRows(p.specs).map((r) => r.key));
    const gaps = [
      ...(noPhoto.has(p.id) ? ['colour photos'] : []),
      ...(recorded.has('moq') || numeric.get(p.id)?.moq_qty ? [] : ['MOQ']),
      ...(recorded.has('packing') || numeric.get(p.id)?.pack_qty ? [] : ['packing']),
      ...(recorded.has('availability') ? [] : ['availability']),
    ];
    if (gaps.length) missing.set(p.id, gaps);
  }
  return missing;
}

export const listMissingDetails = cache(async () => readMissingDetails(await createClient()));

export async function getProductForMedia(id: string): Promise<MediaProduct | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_product_for_media', { p_product_id: id });
  if (error) throw new Error(error.message);
  return (data as MediaProduct | null) ?? null;
}

/**
 * get_product_submission (039): everything about one product, for the submission and change-request forms. Since 042 the
 * price fields of a live product are null for a person without manage_products; since 054 also any product whose prices
 * that person did not type themselves (`products.prices_set_by`), GST rate included.
 */
export type ProductSubmission = Pick<
  ProductRow,
  'id' | 'sku_code' | 'name' | 'brand' | 'sub_brand' | 'categories' | 'tags' | 'description' | 'specs' | 'manufacturer_info' | 'pieces_per_set' | 'publish_status' | 'is_active' | 'review_note' | 'submitted_by' | 'updated_at'
> & {
  mrp_price: number | null;
  dp_price: number | null;
  /** Null where prices are hidden (054). */
  gst_rate: number | null;
  /** (054) false = the prices are not this caller's to see; the form must not be filled from the blanks. Missing = true (pre-054). */
  prices_visible?: boolean;
  variants: (Pick<VariantRow, 'id' | 'variant_sku' | 'color_name' | 'color_hex' | 'images' | 'is_hero' | 'is_active'> & { price_delta: number | null })[];
};

/** Null when the database will not show it: someone else's unpublished product, for a person without manage_products. */
export async function getProductSubmission(id: string): Promise<ProductSubmission | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_product_submission', { p_product_id: id });
  if (error) throw new Error(error.message);
  return (data as ProductSubmission | null) ?? null;
}

export function heroImagePath(variants: Pick<VariantRow, 'is_hero' | 'images'>[]): string | null {
  const hero = variants.find((v) => v.is_hero && v.images.length) ?? variants.find((v) => v.images.length);
  return hero?.images[0] ?? null;
}
