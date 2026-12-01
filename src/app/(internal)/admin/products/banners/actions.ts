'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorizePermission } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PRODUCT_IMAGES_BUCKET } from '@/lib/products';
import { BRAND_VIEWS, HERO_BANNERS_KEY, HERO_BANNER_PATH_RE, type HeroBannerPaths } from '@/lib/catalogue-shared';
import type { ActionResult } from '@/lib/utils';

/*
 * Home hero banners: one optional image per catalogue view, stored as paths in app_settings.hero_banners.
 * Catalogue editors (manage_products) and the owner. RLS (migration 009) lets them write ONLY that key of app_settings;
 * company profile, bank details, terms and the advance rate stay owner-written in /admin/settings.
 */

const viewSchema = z.enum(BRAND_VIEWS);

async function currentBanners(supabase: Awaited<ReturnType<typeof createClient>>): Promise<HeroBannerPaths> {
  const { data } = await supabase.from('app_settings').select('value').eq('key', HERO_BANNERS_KEY).maybeSingle();
  const value = (data?.value ?? {}) as Record<string, unknown>;
  const out: HeroBannerPaths = {};
  for (const view of BRAND_VIEWS) {
    const path = value[view];
    if (typeof path === 'string' && HERO_BANNER_PATH_RE.test(path)) out[view] = path;
  }
  return out;
}

async function writeBanners(supabase: Awaited<ReturnType<typeof createClient>>, banners: HeroBannerPaths) {
  return supabase.from('app_settings').upsert({ key: HERO_BANNERS_KEY, value: banners }, { onConflict: 'key' });
}

/** The browser has already compressed and uploaded the image (product-images, banners/ only); this records its path and drops the previous file. */
export async function saveHeroBanner(view: unknown, path: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const v = viewSchema.safeParse(view);
  if (!v.success) return { ok: false, error: 'Unknown banner.' };
  // Only a path this feature would have written for this very view.
  if (typeof path !== 'string' || !HERO_BANNER_PATH_RE.test(path) || !path.startsWith(`banners/${v.data.toLowerCase()}-`)) {
    return { ok: false, error: 'That image path is not valid.' };
  }

  const supabase = await createClient();
  const banners = await currentBanners(supabase);
  const previous = banners[v.data];
  const { error } = await writeBanners(supabase, { ...banners, [v.data]: path });
  if (error) {
    await supabase.storage.from(PRODUCT_IMAGES_BUCKET).remove([path]); // do not leave an unused upload behind
    return { ok: false, error: error.message };
  }
  if (previous && previous !== path) await supabase.storage.from(PRODUCT_IMAGES_BUCKET).remove([previous]);
  revalidatePath('/admin/products/banners');
  revalidatePath('/');
  return { ok: true };
}

export async function removeHeroBanner(view: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const v = viewSchema.safeParse(view);
  if (!v.success) return { ok: false, error: 'Unknown banner.' };

  const supabase = await createClient();
  const { [v.data]: previous, ...rest } = await currentBanners(supabase);
  const { error } = await writeBanners(supabase, rest);
  if (error) return { ok: false, error: error.message };
  if (previous) await supabase.storage.from(PRODUCT_IMAGES_BUCKET).remove([previous]);
  revalidatePath('/admin/products/banners');
  revalidatePath('/');
  return { ok: true };
}
