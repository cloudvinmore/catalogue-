'use server';

import { removeMedia } from '@/lib/storage-urls';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { MEDIA_ACCESS } from '@/lib/auth/permissions';
import { authorizePermission } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PRODUCT_IMAGES_BUCKET } from '@/lib/products';
import { newColourSchema, productDraftSchema, productMediaSchema, productPricingSchema, productSchema, sendBackSchema, specsToJson, toRpcProduct } from '@/lib/validation/product';
import type { PublishStatus } from '@/lib/publish';
import type { ActionResult } from '@/lib/utils';

/*
 * Product writes for the owner and catalogue editors (manage_products: needs dealer price, never warehouse / production).
 * Every write goes through the caller's session, so RLS (migration 009) and admin_upsert_products re-check the same flag.
 * Graphics (manage_media) gets the price-free actions only: drafts, details, photos, confirm and resubmit, each through a
 * database function that cannot read out or accept a price (migrations 013 and 018).
 */

function friendlyDbError(message: string): string {
  if (/products_sku_code_key/.test(message)) return 'Another product already uses this SKU code.';
  if (/product_variants_variant_sku_key/.test(message)) return 'One of the colour SKUs is already used by another product.';
  if (/product_variants_one_hero/.test(message)) return 'Only one colour can be the main colour.';
  if (/products_prices_vs_status/.test(message)) return 'Set a DP and MRP above ₹0 before publishing.';
  return message;
}

/** The migration's own refusals (access, input, duplicate, not found) are sentences people can read; anything else is not. */
function rpcMessage(error: { code?: string; message: string }, fallback: string): string {
  return ['22023', '23505', '42501', 'P0002'].includes(error.code ?? '') ? error.message : fallback;
}

/** Pages and the Pending badge (it lives in the shell) all move with a product's status. */
const refresh = (id?: string) => {
  revalidatePath('/', 'layout');
  for (const path of ['/catalogue', '/pending', '/admin/products']) revalidatePath(path);
  if (id) {
    revalidatePath(`/pending/products/${id}`);
    revalidatePath(`/admin/products/${id}`);
    revalidatePath(`/products/${id}`);
  }
};

const uuid = z.string().uuid();

async function existingImages(supabase: Awaited<ReturnType<typeof createClient>>, productIds: string[]) {
  if (productIds.length === 0) return [] as string[];
  const { data } = await supabase.from('product_variants').select('images').in('product_id', productIds);
  return (data ?? []).flatMap((r) => (r.images as string[]) ?? []);
}

/**
 * Save from the full product form. A new product without a photo (or sent on purpose) waits for Graphics, hidden. A product
 * still waiting is published only with a photo on it; a live product's status is never changed from here.
 */
export async function saveProduct(input: unknown): Promise<ActionResult<{ id: string; status: PublishStatus }>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;

  const parsed = productSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the highlighted fields.' };
  const product = parsed.data;

  const supabase = await createClient();
  let current: PublishStatus | null = null;
  if (product.id) {
    const { data: row } = await supabase.from('products').select('publish_status').eq('id', product.id).maybeSingle();
    if (!row) return { ok: false, error: 'Product not found.' };
    current = row.publish_status as PublishStatus;
  }
  const hasPhoto = product.variants.some((v) => v.is_active && v.images.length);
  let status = product.publish_status;
  if (!current) status = status === 'PENDING_MEDIA' || !hasPhoto ? 'PENDING_MEDIA' : 'PUBLISHED';
  else if (current === 'PUBLISHED') status = undefined;
  else if (status === 'PUBLISHED' && !hasPhoto) return { ok: false, error: 'Add a photo before publishing, or leave it with Graphics.' };
  // Publishing a waiting product turns it on: its stored switch is off only because it was waiting.
  const is_active = current && current !== 'PUBLISHED' && status === 'PUBLISHED' ? true : product.is_active;

  const before = product.id ? await existingImages(supabase, [product.id]) : [];
  const { data, error } = await supabase.rpc('admin_upsert_products', {
    p_products: [toRpcProduct({ ...product, is_active, publish_status: status })],
    p_prune_variants: true,
  });
  if (error) return { ok: false, error: friendlyDbError(error.message) };

  const id = (data as { ids: string[] }).ids[0];

  // Delete photos that are no longer referenced by this product.
  const kept = new Set(product.variants.flatMap((v) => v.images));
  const orphans = before.filter((p) => !kept.has(p));
  if (orphans.length) await removeMedia(supabase, PRODUCT_IMAGES_BUCKET, orphans);

  refresh(id);
  return { ok: true, data: { id, status: status ?? current ?? 'PUBLISHED' } };
}

export async function deleteProduct(id: string): Promise<ActionResult> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: 'Unknown product.' };

  const supabase = await createClient();
  const images = await existingImages(supabase, [id]);
  const { error } = await supabase.from('products').delete().eq('id', id);
  if (error) return { ok: false, error: error.message };
  if (images.length) await removeMedia(supabase, PRODUCT_IMAGES_BUCKET, images);

  refresh(id);
  return { ok: true };
}

/** Name, brand, categories, tags, description, specifications, colour names, photos and main colour. Prices, SKUs and status cannot be sent. */
export async function saveProductMedia(input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const parsed = productMediaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the highlighted fields.' };
  const { id, name, brand, categories, tags, description, specs, variants } = parsed.data;

  const supabase = await createClient();
  const details = { name, brand, categories, description, specs: specsToJson(specs), ...(tags ? { tags } : {}) };
  const { error } = await supabase.rpc('update_product_details', { p_product_id: id, p_details: details });
  if (error) return { ok: false, error: rpcMessage(error, 'The details were not saved.') };

  const orphans: string[] = [];
  for (const v of variants) {
    if (v.color_name !== undefined) {
      const named = await supabase.rpc('update_variant_details', { p_variant_id: v.id, p_color_name: v.color_name, p_color_hex: v.color_hex ?? '' });
      if (named.error) return { ok: false, error: rpcMessage(named.error, 'The colour name was not saved.') };
    }
    const res = await supabase.rpc('update_variant_media', { p_variant_id: v.id, p_images: v.images, p_is_hero: v.is_hero });
    if (res.error) return { ok: false, error: rpcMessage(res.error, 'The photos were not saved.') };
    orphans.push(...((res.data as string[] | null) ?? []));
  }
  if (orphans.length) await removeMedia(supabase, PRODUCT_IMAGES_BUCKET, orphans);

  refresh(id);
  return { ok: true };
}

/** A new colour on an existing product. No price is read or sent: it starts at the product's own price. */
export async function addProductColour(input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const parsed = newColourSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the colour.' };
  const { product_id, variant_sku, color_name, color_hex } = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase.rpc('add_product_colour', { p_product_id: product_id, p_variant_sku: variant_sku, p_color_name: color_name, p_color_hex: color_hex });
  if (error) return { ok: false, error: rpcMessage(error, 'The colour was not added.') };
  refresh(product_id);
  return { ok: true };
}

/** Graphics: a new product from photos and details. It stays hidden, without a price, until a manager prices it. */
export async function createProductDraft(input: unknown): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const parsed = productDraftSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the highlighted fields.' };
  const { specs, ...draft } = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('create_product_draft', { p_product: { ...draft, specs: specsToJson(specs) } });
  if (error) return { ok: false, error: rpcMessage(error, 'The draft was not saved.') };
  refresh(data as string);
  return { ok: true, data: { id: data as string } };
}

/** Photos are on a product a manager already priced: it goes live (the database checks the photo and the prices). */
export async function confirmProductMedia(id: string): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success) return { ok: false, error: 'Unknown product.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('confirm_product_media', { p_product_id: id });
  if (error) return { ok: false, error: rpcMessage(error, 'The product was not added to the catalogue.') };
  refresh(id);
  return { ok: true };
}

/** A draft that was sent back, fixed, goes to pricing again. */
export async function resubmitProductDraft(id: string): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success) return { ok: false, error: 'Unknown product.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('resubmit_product_draft', { p_product_id: id });
  if (error) return { ok: false, error: rpcMessage(error, 'The draft was not resubmitted.') };
  refresh(id);
  return { ok: true };
}

const HANDLED = 'Someone else has already handled this product. Reload the page.';

/**
 * Verify & Publish: a manager prices a waiting product and it goes live. One without a photo (an older unpriced row, or a
 * photo removed since) keeps the prices and goes to Graphics instead, hidden until they add one.
 */
export async function priceAndPublishProduct(input: unknown): Promise<ActionResult<{ status: PublishStatus }>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = productPricingSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the prices.' };
  const { id, ...prices } = parsed.data;

  const supabase = await createClient();
  const { data: colours } = await supabase.from('product_variants').select('images').eq('product_id', id).eq('is_active', true);
  const status: PublishStatus = colours?.some((v) => (v.images as string[]).length) ? 'PUBLISHED' : 'PENDING_MEDIA';

  const { data, error } = await supabase
    .from('products')
    .update({ ...prices, publish_status: status, is_active: status === 'PUBLISHED', review_note: null })
    .eq('id', id)
    .eq('publish_status', 'PENDING_PRICING')
    .select('id');
  if (error) return { ok: false, error: friendlyDbError(error.message) };
  if (!data?.length) return { ok: false, error: HANDLED };
  refresh(id);
  return { ok: true, data: { status } };
}

/** Back to Graphics with a note saying what to change. */
export async function sendBackProduct(input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = sendBackSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Say what needs changing.' };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from('products')
    .update({ publish_status: 'CHANGES_REQUESTED', review_note: parsed.data.note, is_active: false })
    .eq('id', parsed.data.id)
    .eq('publish_status', 'PENDING_PRICING')
    .select('id');
  if (error) return { ok: false, error: friendlyDbError(error.message) };
  if (!data?.length) return { ok: false, error: HANDLED };
  refresh(parsed.data.id);
  return { ok: true };
}

/** Remove photos uploaded during an unsaved edit (called when the form is abandoned). */
export async function discardUploads(paths: string[]): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const safe = z.array(z.string().regex(/^products\/[A-Z0-9._-]+\/[A-Z0-9._-]+\/[0-9a-f-]{36}\.webp$/)).max(50).safeParse(paths);
  if (!safe.success || safe.data.length === 0) return { ok: true };

  const supabase = await createClient();
  // Never delete a path that a saved variant still references (hidden colours included, which media editors cannot read).
  const { data, error } = await supabase.rpc('unreferenced_product_images', { p_paths: safe.data });
  if (error) return { ok: false, error: error.message };
  const removable = (data as string[] | null) ?? [];
  if (removable.length) await removeMedia(supabase, PRODUCT_IMAGES_BUCKET, removable);
  return { ok: true };
}

const importBatch = z.array(productSchema).min(1).max(100);

export async function importProducts(input: unknown): Promise<ActionResult<{ products: number; variants: number }>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;

  const parsed = importBatch.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: `Row data is invalid (${issue?.path.join('.')}: ${issue?.message}). Re-check the file.` };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('admin_upsert_products', {
    p_products: parsed.data.map(toRpcProduct),
    p_prune_variants: false,
  });
  if (error) return { ok: false, error: friendlyDbError(error.message) };

  refresh();
  const result = data as { products: number; variants: number };
  return { ok: true, data: { products: result.products, variants: result.variants } };
}
