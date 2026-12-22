import 'server-only';
import { createClient } from '@/lib/supabase/server';
import {
  autoVariantSku,
  planProduct,
  type BulkAccess,
  type DraftProduct,
  type ExistingProduct,
  type ExistingVariant,
  type PlanOutcome,
  type SheetProduct,
  type UpsertProduct,
} from '@/lib/bulk-products';
import { getProductForMedia, listProductsForMedia } from '@/lib/products';
import type { Brand } from '@/lib/types';

/*
 * Reading what exists and writing what the plan decided (migration 051). Every call is made with the caller's own session, so RLS
 * and the 039 triggers judge it again. Which tables are read depends on the access:
 *   full  (manage_products): products and product_variants, prices included.
 *   media (Digital Marketing, Graphics): products_public / product_variants_public and the price-free media functions only.
 *         No price column is named anywhere in that branch, so none can be selected.
 */

type Client = Awaited<ReturnType<typeof createClient>>;

const PRICE_FREE_PRODUCT = 'id, sku_code, name, brand, sub_brand, categories, tags, description, manufacturer_info, specs, pieces_per_set, is_active';
const PRICE_FREE_VARIANT = 'id, product_id, variant_sku, color_name, color_hex, images, is_hero, is_active';
const FULL_PRODUCT = `${PRICE_FREE_PRODUCT}, publish_status, mrp_price, dp_price, gst_rate, product_variants(id, variant_sku, color_name, color_hex, price_delta, images, is_hero, is_active)`;

type PriceFreeRow = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  sub_brand: string | null;
  categories: string[] | null;
  tags: string[] | null;
  description: string | null;
  manufacturer_info: string | null;
  specs: Record<string, unknown> | null;
  pieces_per_set: number;
  is_active: boolean;
};
type PriceFreeVariant = { id: string; product_id: string; variant_sku: string; color_name: string; color_hex: string | null; images: string[] | null; is_hero: boolean; is_active: boolean };

const num = (v: unknown) => (v == null ? null : Number(v));

function fromPriceFree(p: PriceFreeRow, status: string, variants: ExistingVariant[]): ExistingProduct {
  return {
    id: p.id,
    sku_code: p.sku_code,
    name: p.name,
    brand: p.brand,
    sub_brand: p.sub_brand,
    categories: p.categories ?? [],
    tags: p.tags ?? [],
    description: p.description,
    manufacturer_info: p.manufacturer_info,
    specs: p.specs,
    pieces_per_set: p.pieces_per_set,
    is_active: p.is_active,
    publish_status: status,
    mrp_price: null,
    dp_price: null,
    gst_rate: null,
    variants,
  };
}

const priceFreeVariant = (v: PriceFreeVariant | { id: string; variant_sku: string; color_name: string; color_hex: string | null; images: string[] | null; is_hero: boolean; is_active: boolean }): ExistingVariant => ({
  id: v.id,
  variant_sku: v.variant_sku,
  color_name: v.color_name,
  color_hex: v.color_hex,
  images: v.images ?? [],
  is_hero: v.is_hero,
  is_active: v.is_active,
  price_delta: null,
});

/** Colour SKUs a sheet may need to be free: the ones it names, and the ones it would make up from a colour name. */
export function candidateVariantSkus(products: SheetProduct[]): string[] {
  const out = new Set<string>();
  for (const p of products) {
    for (const v of p.variants) {
      const sku = v.variant_sku ?? (v.color_name ? autoVariantSku(p.sku_code, v.color_name) : null);
      if (sku) out.add(sku);
    }
  }
  return [...out];
}

export type Loaded = { existing: Map<string, ExistingProduct>; taken: Map<string, string> };

/** The rows for these SKUs as the caller is allowed to read them, and which colour SKUs other products already hold. */
export async function loadExisting(access: BulkAccess, products: SheetProduct[]): Promise<Loaded> {
  const supabase = await createClient();
  const skus = products.map((p) => p.sku_code);
  const candidates = candidateVariantSkus(products);
  return access === 'full' ? loadFull(supabase, skus, candidates) : loadMedia(supabase, skus, candidates);
}

async function loadFull(supabase: Client, skus: string[], candidates: string[]): Promise<Loaded> {
  const existing = new Map<string, ExistingProduct>();
  const { data, error } = await supabase.from('products').select(FULL_PRODUCT).in('sku_code', skus);
  if (error) throw new Error('The current products could not be read.');
  for (const row of (data ?? []) as unknown as (PriceFreeRow & { publish_status: string; mrp_price: number; dp_price: number; gst_rate: number; product_variants: (Omit<PriceFreeVariant, 'product_id'> & { price_delta: number })[] })[]) {
    existing.set(row.sku_code, {
      ...fromPriceFree(row, row.publish_status, []),
      mrp_price: num(row.mrp_price),
      dp_price: num(row.dp_price),
      gst_rate: num(row.gst_rate),
      variants: row.product_variants.map((v) => ({ ...priceFreeVariant(v), price_delta: num(v.price_delta) })),
    });
  }
  const taken = new Map<string, string>();
  if (candidates.length) {
    const { data: held, error: heldError } = await supabase.from('product_variants').select('variant_sku, product_id').in('variant_sku', candidates);
    if (heldError) throw new Error('The colour codes could not be checked.');
    for (const v of (held ?? []) as { variant_sku: string; product_id: string }[]) taken.set(v.variant_sku, v.product_id);
  }
  return { existing, taken };
}

async function loadMedia(supabase: Client, skus: string[], candidates: string[]): Promise<Loaded> {
  const existing = new Map<string, ExistingProduct>();
  const { data, error } = await supabase.from('products_public').select(PRICE_FREE_PRODUCT).in('sku_code', skus);
  if (error) throw new Error('The current products could not be read.');
  const live = (data ?? []) as unknown as PriceFreeRow[];
  const byProduct = new Map<string, ExistingVariant[]>();
  if (live.length) {
    const { data: colours, error: colourError } = await supabase.from('product_variants_public').select(PRICE_FREE_VARIANT).in('product_id', live.map((p) => p.id));
    if (colourError) throw new Error('The current colours could not be read.');
    for (const v of (colours ?? []) as unknown as PriceFreeVariant[]) byProduct.set(v.product_id, [...(byProduct.get(v.product_id) ?? []), priceFreeVariant(v)]);
  }
  for (const p of live) existing.set(p.sku_code, fromPriceFree(p, 'PUBLISHED', byProduct.get(p.id) ?? []));

  // Not in the live view: a product that is switched off, or one still waiting. The price-free list says which.
  const missing = skus.filter((s) => !existing.has(s));
  if (missing.length) {
    const wanted = new Set(missing);
    const list = (await listProductsForMedia()).filter((p) => wanted.has(p.sku_code));
    for (const p of list) {
      if (p.publish_status !== 'PUBLISHED') {
        existing.set(p.sku_code, {
          id: p.id, sku_code: p.sku_code, name: p.name, brand: p.brand, sub_brand: null, categories: p.categories, tags: [], description: null,
          manufacturer_info: null, specs: null, pieces_per_set: 1, is_active: false, publish_status: p.publish_status,
          mrp_price: null, dp_price: null, gst_rate: null, variants: [],
        });
        continue;
      }
      const detail = await getProductForMedia(p.id);
      if (!detail) continue;
      existing.set(p.sku_code, fromPriceFree(
        { id: detail.id, sku_code: detail.sku_code, name: detail.name, brand: detail.brand, sub_brand: detail.sub_brand, categories: detail.categories, tags: detail.tags ?? [], description: detail.description, manufacturer_info: null, specs: detail.specs, pieces_per_set: detail.pieces_per_set ?? 1, is_active: detail.is_active },
        detail.publish_status,
        detail.variants.map(priceFreeVariant),
      ));
    }
  }

  const taken = new Map<string, string>();
  if (candidates.length) {
    const { data: held, error: heldError } = await supabase.from('product_variants_public').select('variant_sku, product_id').in('variant_sku', candidates);
    if (heldError) throw new Error('The colour codes could not be checked.');
    for (const v of (held ?? []) as { variant_sku: string; product_id: string }[]) taken.set(v.variant_sku, v.product_id);
  }
  return { existing, taken };
}

/** Plan every product of the request against the live rows. The same call serves the preview and the apply step. */
export async function planAll(access: BulkAccess, products: SheetProduct[]): Promise<PlanOutcome[]> {
  const { existing, taken } = await loadExisting(access, products);
  return products.map((p) => planProduct(p, existing.get(p.sku_code) ?? null, access, taken));
}

/* ---- download ---- */

/** Every live product (a Manager: switched-off ones too), with the colours on sale. Price-free for `media`. */
export async function loadExportProducts(access: BulkAccess): Promise<ExistingProduct[]> {
  const supabase = await createClient();
  if (access === 'full') {
    const out: ExistingProduct[] = [];
    for (let from = 0; ; from += 200) {
      const { data, error } = await supabase.from('products').select(FULL_PRODUCT).eq('publish_status', 'PUBLISHED').order('sku_code').range(from, from + 199);
      if (error) throw new Error('The products could not be read.');
      for (const row of (data ?? []) as unknown as (PriceFreeRow & { publish_status: string; mrp_price: number; dp_price: number; gst_rate: number; product_variants: (Omit<PriceFreeVariant, 'product_id'> & { price_delta: number })[] })[]) {
        out.push({
          ...fromPriceFree(row, row.publish_status, []),
          mrp_price: num(row.mrp_price),
          dp_price: num(row.dp_price),
          gst_rate: num(row.gst_rate),
          variants: row.product_variants.map((v) => ({ ...priceFreeVariant(v), price_delta: num(v.price_delta) })),
        });
      }
      if ((data?.length ?? 0) < 200) return out;
    }
  }

  const products: PriceFreeRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('products_public').select(PRICE_FREE_PRODUCT).order('sku_code').range(from, from + 999);
    if (error) throw new Error('The products could not be read.');
    products.push(...((data ?? []) as unknown as PriceFreeRow[]));
    if ((data?.length ?? 0) < 1000) break;
  }
  const colours = new Map<string, ExistingVariant[]>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('product_variants_public').select(PRICE_FREE_VARIANT).order('id').range(from, from + 999);
    if (error) throw new Error('The colours could not be read.');
    for (const v of (data ?? []) as unknown as PriceFreeVariant[]) colours.set(v.product_id, [...(colours.get(v.product_id) ?? []), priceFreeVariant(v)]);
    if ((data?.length ?? 0) < 1000) break;
  }
  return products.map((p) => fromPriceFree(p, 'PUBLISHED', colours.get(p.id) ?? []));
}

/* ---- writing ---- */

export type Failure = { sku: string; reason: string };

/** The migrations' own refusals are sentences people can read; anything else is not. */
function reasonOf(error: { code?: string; message: string }, fallback: string): string {
  if (/products_sku_code_key/.test(error.message)) return 'Another product already uses this product code.';
  if (/product_variants_variant_sku_key/.test(error.message)) return 'One of the colour codes is already used by another product.';
  if (/product_variants_one_hero/.test(error.message)) return 'Only one colour can be the main colour.';
  return ['22023', '23505', '42501', 'P0002', 'P0001'].includes(error.code ?? '') && !/^duplicate key|^new row for relation/.test(error.message) ? error.message : fallback;
}

/**
 * admin_upsert_products (a Manager or the owner). A batch is one transaction, so a refusal takes the whole batch with it: those
 * products are then sent one at a time, so one bad row costs only itself.
 */
export async function applyUpserts(products: UpsertProduct[]): Promise<{ saved: string[]; failed: Failure[] }> {
  const supabase = await createClient();
  const saved: string[] = [];
  const failed: Failure[] = [];
  const send = (batch: UpsertProduct[]) => supabase.rpc('admin_upsert_products', { p_products: batch, p_prune_variants: false });
  for (let i = 0; i < products.length; i += 20) {
    const batch = products.slice(i, i + 20);
    const res = await send(batch);
    if (!res.error) {
      saved.push(...batch.map((p) => p.sku_code));
      continue;
    }
    for (const p of batch) {
      const one = await send([p]);
      if (one.error) failed.push({ sku: p.sku_code, reason: reasonOf(one.error, 'This product was not saved.') });
      else saved.push(p.sku_code);
    }
  }
  return { saved, failed };
}

/** bulk_submit_product_drafts: hidden drafts waiting for photos. The function answers for every SKU. */
export async function applyDrafts(drafts: DraftProduct[]): Promise<{ saved: string[]; failed: Failure[] }> {
  const supabase = await createClient();
  const saved: string[] = [];
  const failed: Failure[] = [];
  for (let i = 0; i < drafts.length; i += 100) {
    const batch = drafts.slice(i, i + 100);
    const { data, error } = await supabase.rpc('bulk_submit_product_drafts', { p_products: batch });
    if (error) {
      for (const d of batch) failed.push({ sku: d.sku_code, reason: reasonOf(error, 'These products were not saved.') });
      continue;
    }
    const results = ((data as { results?: { sku: string; ok: boolean; error?: string }[] } | null)?.results ?? []);
    for (const r of results) {
      if (r.ok) saved.push(r.sku);
      else failed.push({ sku: r.sku, reason: r.error ?? 'This product was not saved.' });
    }
  }
  return { saved, failed };
}

/** submit_product_update_request, one product at a time: another person's waiting request stops that product only. */
export async function applyRequests(requests: { sku: string; productId: string; changes: object }[], note: string): Promise<{ saved: string[]; failed: Failure[] }> {
  const supabase = await createClient();
  const saved: string[] = [];
  const failed: Failure[] = [];
  for (const r of requests) {
    const { error } = await supabase.rpc('submit_product_update_request', { p_product_id: r.productId, p_changes: r.changes, p_note: note || null });
    if (error) failed.push({ sku: r.sku, reason: reasonOf(error, 'The request was not sent.') });
    else saved.push(r.sku);
  }
  return { saved, failed };
}
