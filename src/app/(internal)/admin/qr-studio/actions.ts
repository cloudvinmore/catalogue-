'use server';

import { z } from 'zod';
import { MEDIA_ACCESS } from '@/lib/auth/permissions';
import { authorizePermission } from '@/lib/auth/session';
import { signThumbPaths } from '@/lib/products';
import { loadTentFacts, type TentFacts } from '@/lib/qr/label-info';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';

const Input = z.object({ productIds: z.array(z.uuid()).min(1, 'Select at least one product.').max(200, 'Print at most 200 tent cards at a time.') });
const ThumbInput = z.object({ productIds: z.array(z.uuid()).min(1).max(100) });

/** Price-free facts for the tent cards (public views only). Open to media rights, like the studio itself. */
export async function getTentCardFacts(input: z.input<typeof Input>): Promise<ActionResult<TentFacts[]>> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return { ok: false, error: auth.error };
  const parsed = Input.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  try {
    return { ok: true, data: await loadTentFacts(parsed.data.productIds) };
  } catch (e) {
    console.error('[qr-studio]', e instanceof Error ? e.message : e);
    return { ok: false, error: 'Unable to load the product details. Please try again.' };
  }
}

/** Signs cover thumbnails lazily for the given product IDs (never trusts client paths). */
export async function getQrStudioThumbs(input: z.input<typeof ThumbInput>): Promise<ActionResult<Record<string, string>>> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return { ok: false, error: auth.error };
  const parsed = ThumbInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Invalid product list.' };
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from('product_variants_public')
      .select('product_id, images, is_hero')
      .in('product_id', parsed.data.productIds)
      .order('is_hero', { ascending: false })
      .order('variant_sku');
    if (error) return { ok: false, error: 'Unable to load thumbnails.' };
    const cover = new Map<string, string>();
    for (const v of (data ?? []) as { product_id: string; images: string[] | null }[]) {
      if (v.images?.[0] && !cover.has(v.product_id)) cover.set(v.product_id, v.images[0]);
    }
    const urls = await signThumbPaths([...new Set(cover.values())]);
    const out: Record<string, string> = {};
    for (const [productId, path] of cover) if (urls[path]) out[productId] = urls[path];
    return { ok: true, data: out };
  } catch (e) {
    console.error('[qr-studio thumbs]', e instanceof Error ? e.message : e);
    return { ok: false, error: 'Unable to load thumbnails.' };
  }
}
