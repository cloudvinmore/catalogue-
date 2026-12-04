'use server';

import { removeMedia } from '@/lib/storage-urls';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { MEDIA_ACCESS } from '@/lib/auth/permissions';
import { authorizePermission } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PRODUCT_IMAGES_BUCKET } from '@/lib/products';
import { productMediaSchema, productSchema, specsToJson, toRpcProduct } from '@/lib/validation/product';
import type { ActionResult } from '@/lib/utils';

/*
 * Product writes for the owner and catalogue editors (manage_products: needs dealer price, never warehouse / production).
 * Every write goes through the caller's session, so RLS (migration 009) and admin_upsert_products re-check the same flag.
 * Marketing (manage_media) gets only saveProductMedia and discardUploads: the media RPCs of migration 013.
 */

function friendlyDbError(message: string): string {
  if (/products_sku_code_key/.test(message)) return 'Another product already uses this SKU code.';
  if (/product_variants_variant_sku_key/.test(message)) return 'One of the colour SKUs is already used by another product.';
  if (/product_variants_one_hero/.test(message)) return 'Only one colour can be the main colour.';
  return message;
}

async function existingImages(supabase: Awaited<ReturnType<typeof createClient>>, productIds: string[]) {
  if (productIds.length === 0) return [] as string[];
  const { data } = await supabase.from('product_variants').select('images').in('product_id', productIds);
  return (data ?? []).flatMap((r) => (r.images as string[]) ?? []);
}

export async function saveProduct(input: unknown): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;

  const parsed = productSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the highlighted fields.' };

  const supabase = await createClient();
  const before = parsed.data.id ? await existingImages(supabase, [parsed.data.id]) : [];

  const { data, error } = await supabase.rpc('admin_upsert_products', {
    p_products: [toRpcProduct(parsed.data)],
    p_prune_variants: true,
  });
  if (error) return { ok: false, error: friendlyDbError(error.message) };

  const id = (data as { ids: string[] }).ids[0];

  // Delete photos that are no longer referenced by this product.
  const kept = new Set(parsed.data.variants.flatMap((v) => v.images));
  const orphans = before.filter((p) => !kept.has(p));
  if (orphans.length) await removeMedia(supabase, PRODUCT_IMAGES_BUCKET, orphans);

  revalidatePath('/admin/products');
  revalidatePath(`/admin/products/${id}`);
  return { ok: true, data: { id } };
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

  revalidatePath('/admin/products');
  return { ok: true };
}

/** Photos, main colour, description and specifications only. Prices, SKUs and status cannot be sent or changed. */
export async function saveProductMedia(input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const parsed = productMediaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the highlighted fields.' };
  const { id, description, specs, variants } = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase.rpc('update_product_media', { p_product_id: id, p_description: description, p_specs: specsToJson(specs) });
  if (error) return { ok: false, error: error.message };

  const orphans: string[] = [];
  for (const v of variants) {
    const res = await supabase.rpc('update_variant_media', { p_variant_id: v.id, p_images: v.images, p_is_hero: v.is_hero });
    if (res.error) return { ok: false, error: res.error.message };
    orphans.push(...((res.data as string[] | null) ?? []));
  }
  if (orphans.length) await removeMedia(supabase, PRODUCT_IMAGES_BUCKET, orphans);

  revalidatePath('/admin/products');
  revalidatePath(`/admin/products/${id}`);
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

  revalidatePath('/admin/products');
  const result = data as { products: number; variants: number };
  return { ok: true, data: { products: result.products, variants: result.variants } };
}
