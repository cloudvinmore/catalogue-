'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorizePermission } from '@/lib/auth/session';
import { loadShadeLibrary } from '@/lib/product-extras';
import type { LibraryShade } from '@/lib/product-extras-shared';
import { PRODUCT_IMAGES_BUCKET } from '@/lib/products';
import { removeMedia } from '@/lib/storage-urls';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';

const swatchPath = z.string().regex(/^products\/shades\/[0-9a-f-]{36}\.webp$/);

const shadeSchema = z.object({
  id: z.string().uuid().nullable(),
  name: z.string().trim().min(1, 'Name the shade.').max(60, 'Keep the name to 60 characters.'),
  hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'The colour must look like #8B5A2B.').nullable(),
  swatchPath: swatchPath.nullable(),
  isActive: z.boolean(),
  /** The photo this save takes the place of. */
  replaced: swatchPath.nullable(),
});

/** Creates or changes a shade. A replaced or removed swatch photo is deleted. */
export async function saveShade(input: unknown): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = shadeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the shade and try again.' };
  const s = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('save_mto_shade', {
    p_id: s.id,
    p_name: s.name,
    p_hex: s.hex,
    p_swatch_path: s.swatchPath,
    p_is_active: s.isActive,
  });
  if (error) {
    const known = ['22023', '23505', '42501', 'P0002'].includes(error.code ?? '');
    return { ok: false, error: known ? error.message : 'The shade was not saved. Try again.' };
  }
  if (s.replaced && s.replaced !== s.swatchPath) await removeMedia(supabase, PRODUCT_IMAGES_BUCKET, [s.replaced]);

  revalidatePath('/admin/products', 'layout');
  return { ok: true, data: { id: data as string } };
}

/** The library again, after shades were added in another tab. */
export async function refreshShades(): Promise<ActionResult<LibraryShade[]>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const shades = await loadShadeLibrary();
  return shades ? { ok: true, data: shades } : { ok: false, error: 'The shade library could not be loaded.' };
}
