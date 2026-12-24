'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { MEDIA_ACCESS } from '@/lib/auth/permissions';
import { authorizePermission } from '@/lib/auth/session';
import { MAX_SHADES_PER_PRODUCT, PRODUCT_FILES_BUCKET } from '@/lib/product-extras-shared';
import { removeMedia } from '@/lib/storage-urls';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';
import { dbMessage } from '@/lib/db-messages';

/*
 * Migrations 057 and 064. save_product_extras decides what the caller may change (media rights alone: video, guide and 3D model only),
 * so an extra key sent by the browser is ignored there, not trusted here.
 */

const filePath = z.string().regex(/^(videos|manuals|3d)\/[0-9a-f-]{36}\/[a-z0-9][a-z0-9-]{0,59}\.(mp4|webm|pdf|glb|usdz)$/);
const quantity = z.number().int().min(1, 'Use a whole number from 1.').max(100000, 'That number is too large.').nullable();

const saveSchema = z.object({
  id: z.string().uuid(),
  moqQty: quantity.optional(),
  packQty: quantity.optional(),
  madeToOrder: z.boolean().optional(),
  shadeIds: z.array(z.string().uuid()).max(MAX_SHADES_PER_PRODUCT).optional(),
  videoPath: filePath.nullable().optional(),
  guidePath: filePath.nullable().optional(),
  modelGlbPath: filePath.nullable().optional(),
  modelUsdzPath: filePath.nullable().optional(),
  modelPlacement: z.enum(['floor', 'wall']).optional(),
  /** Files sent to Storage on this screen: any that did not end up on the product is removed. */
  uploaded: z.array(filePath).max(20),
});

type Client = Awaited<ReturnType<typeof createClient>>;

/** Deletes the files among `paths` that no product points at. Never throws: a leftover file is not worth a failed save. */
async function removeOrphans(supabase: Client, paths: string[]) {
  if (!paths.length) return;
  const { data, error } = await supabase.rpc('unreferenced_product_files', { p_paths: paths });
  if (error) return console.error('[product extras] orphan check', error.message);
  const gone = (data as string[] | null) ?? [];
  if (gone.length) await removeMedia(supabase, PRODUCT_FILES_BUCKET, gone);
}

export async function saveProductExtras(input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the values and try again.' };
  const { id, uploaded, moqQty, packQty, madeToOrder, shadeIds, videoPath, guidePath, modelGlbPath, modelUsdzPath, modelPlacement } = parsed.data;

  const supabase = await createClient();
  const before = await supabase.rpc('get_product_extras', { p_product_id: id });
  const old = (before.data ?? {}) as Partial<Record<'video_path' | 'manual_path' | 'model_glb_path' | 'model_usdz_path', string | null>>;
  // JSON drops undefined keys, and an absent key is left as it is.
  const { error } = await supabase.rpc('save_product_extras', {
    p_product_id: id,
    p_payload: {
      moq_qty: moqQty,
      pack_qty: packQty,
      made_to_order: madeToOrder,
      shade_ids: shadeIds,
      video_path: videoPath,
      manual_path: guidePath,
      model_glb_path: modelGlbPath,
      model_usdz_path: modelUsdzPath,
      model_ar_placement: modelPlacement,
    },
  });
  if (error) {
    return { ok: false, error: dbMessage(error, 'Unable to save the order details and files. Please try again.', 'product extras') };
  }

  const replaced = [
    videoPath !== undefined ? old.video_path : null,
    guidePath !== undefined ? old.manual_path : null,
    modelGlbPath !== undefined ? old.model_glb_path : null,
    // Removing the model drops its iPhone file in the database too.
    modelUsdzPath !== undefined || modelGlbPath === null ? old.model_usdz_path : null,
  ];
  await removeOrphans(supabase, [...replaced, ...uploaded].filter((p): p is string => Boolean(p)));

  revalidatePath(`/admin/products/${id}`);
  revalidatePath(`/products/${id}`);
  // Both doors' product pages, by route (the code is not known here), so a new or removed video or 3D model is never served stale.
  revalidatePath('/(internal)/p/[sku]', 'page');
  revalidatePath('/(dealer-app)/dealer/products/[id]', 'page');
  revalidatePath('/(dealer-app)/dealer/p/[sku]', 'page');
  revalidatePath('/pending', 'layout');
  return { ok: true };
}

/** Files uploaded on a form that was then abandoned. */
export async function discardProductFiles(paths: string[]): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const safe = z.array(filePath).max(20).safeParse(paths);
  if (safe.success) await removeOrphans(await createClient(), safe.data);
  return { ok: true };
}
