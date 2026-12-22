'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { saveProductPhotos } from '@/app/(internal)/admin/products/actions';
import { MEDIA_ACCESS } from '@/lib/auth/permissions';
import { authorizePermission } from '@/lib/auth/session';
import { assertPriceFree } from '@/lib/price-guard';
import { getProductForMedia, signImagePaths } from '@/lib/products';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';
import { canUseTempMarketingMedia } from './access';
import { TEMP_MARKETING_MEDIA_ENABLED, TEMP_MARKETING_MEDIA_ROUTE } from './config';
import { upsertTempMediaStatus } from './tracker-adapter';
import type { TempMediaPhotoProduct } from './types';

async function guard() {
  if (!TEMP_MARKETING_MEDIA_ENABLED) {
    return { ok: false as const, error: 'This temporary tool is currently disabled.' };
  }
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  if (!canUseTempMarketingMedia(auth.profile)) {
    return { ok: false as const, error: 'This tool is available to Digital Marketing only.' };
  }
  return auth;
}

const flagSchema = z.strictObject({
  productId: z.string().uuid(),
  flag: z.enum(['photo_done', 'details_pending']),
  value: z.boolean(),
});

/** Toggle `photo_done` or `details_pending` for one product (isolated table + Digital Marketing RLS). */
export async function setTempMediaFlag(input: unknown): Promise<ActionResult> {
  const auth = await guard();
  if (!auth.ok) return auth;

  const parsed = flagSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Unable to process this request. Please try again.' };

  const supabase = await createClient();
  const res = await upsertTempMediaStatus(supabase, {
    productId: parsed.data.productId,
    flag: parsed.data.flag,
    value: parsed.data.value,
    updatedBy: auth.profile.id,
  });
  if (!res.ok) return { ok: false, error: res.error };

  revalidatePath(TEMP_MARKETING_MEDIA_ROUTE);
  return { ok: true };
}

/** Loads active colour variants and signed image URLs for the photo editor (strictly price-free). */
export async function loadTempMediaProductPhotos(productId: string): Promise<ActionResult<{ product: TempMediaPhotoProduct }>> {
  const auth = await guard();
  if (!auth.ok) return auth;
  if (!z.string().uuid().safeParse(productId).success) {
    return { ok: false, error: 'This product could not be found. Refresh the page and try again.' };
  }

  const product = await getProductForMedia(productId).catch(() => null);
  if (!product) return { ok: false, error: 'Unable to open this product.' };

  const activeVariants = product.variants.filter((v) => v.is_active !== false);
  const signedUrls = await signImagePaths(activeVariants.flatMap((v) => v.images));
  const payload: TempMediaPhotoProduct = assertPriceFree(
    {
      id: product.id,
      sku_code: product.sku_code,
      name: product.name,
      brand: product.brand,
      publish_status: product.publish_status,
      variants: activeVariants,
      signedUrls,
    },
    'temp marketing media photos',
  );

  return { ok: true, data: { product: payload } };
}

/** Saves uploaded/reordered/replaced photos through the app's real `saveProductPhotos` action. */
export async function saveTempMediaProductPhotos(input: unknown): Promise<ActionResult> {
  const auth = await guard();
  if (!auth.ok) return auth;

  const res = await saveProductPhotos(input);
  if (res.ok) revalidatePath(TEMP_MARKETING_MEDIA_ROUTE);
  return res;
}
