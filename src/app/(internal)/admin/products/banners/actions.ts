'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorizePermission } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PRODUCT_IMAGES_BUCKET } from '@/lib/products';
import {
  BRAND_VIEWS,
  HERO_BANNERS_KEY,
  HERO_BANNER_PATH_RE,
  MAX_BANNER_DELAY_MS,
  MAX_HERO_SLIDES,
  MIN_BANNER_DELAY_MS,
  normalizeHeroBanners,
  type BrandView,
  type HeroBannerPaths,
  type NormalizedHeroBanners,
} from '@/lib/catalogue-shared';
import type { ActionResult } from '@/lib/utils';

/*
 * Home hero banners: up to 6 optional slides per catalogue view + auto-slide delay (`delayMs`),
 * stored in app_settings.hero_banners. Catalogue editors (manage_products) and the owner only;
 * RLS (migration 009) lets them write ONLY this key of app_settings.
 */

const viewSchema = z.enum(BRAND_VIEWS);
const delaySchema = z.number().int().min(MIN_BANNER_DELAY_MS).max(MAX_BANNER_DELAY_MS);

function validPathFor(view: BrandView, path: unknown): path is string {
  return typeof path === 'string' && HERO_BANNER_PATH_RE.test(path) && path.startsWith(`banners/${view.toLowerCase()}-`);
}

async function currentBanners(supabase: Awaited<ReturnType<typeof createClient>>): Promise<NormalizedHeroBanners> {
  const { data } = await supabase.from('app_settings').select('value').eq('key', HERO_BANNERS_KEY).maybeSingle();
  return normalizeHeroBanners(data?.value);
}

function serializeBanners(state: NormalizedHeroBanners): HeroBannerPaths {
  const out: HeroBannerPaths = { delayMs: state.delayMs };
  for (const view of BRAND_VIEWS) {
    if (state[view].length > 0) out[view] = state[view];
  }
  return out;
}

async function writeBanners(supabase: Awaited<ReturnType<typeof createClient>>, state: NormalizedHeroBanners) {
  return supabase.from('app_settings').upsert({ key: HERO_BANNERS_KEY, value: serializeBanners(state) }, { onConflict: 'key' });
}

/** Appends a newly uploaded WebP slide (`banners/<view>-<stamp>.webp`, max 6 per view) into hero_banners. */
export async function saveHeroBanner(view: unknown, path: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const v = viewSchema.safeParse(view);
  if (!v.success) return { ok: false, error: 'Unknown banner.' };
  if (!validPathFor(v.data, path)) {
    return { ok: false, error: 'That image path is not valid.' };
  }

  const supabase = await createClient();
  const banners = await currentBanners(supabase);
  const existing = banners[v.data];
  if (existing.includes(path)) return { ok: true };
  if (existing.length >= MAX_HERO_SLIDES) {
    await supabase.storage.from(PRODUCT_IMAGES_BUCKET).remove([path]);
    return { ok: false, error: `Maximum ${MAX_HERO_SLIDES} slides per brand.` };
  }

  const next: NormalizedHeroBanners = { ...banners, [v.data]: [...existing, path] };
  const { error } = await writeBanners(supabase, next);
  if (error) {
    await supabase.storage.from(PRODUCT_IMAGES_BUCKET).remove([path]); // avoid orphaned upload on DB failure
    return { ok: false, error: error.message };
  }

  revalidatePath('/admin/products/banners');
  revalidatePath('/');
  return { ok: true };
}

/** Updates slide ordering for a single catalogue view without changing stored files. */
export async function reorderHeroBanners(view: unknown, orderedPaths: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const v = viewSchema.safeParse(view);
  if (!v.success) return { ok: false, error: 'Unknown banner.' };
  const list = z.array(z.string()).max(MAX_HERO_SLIDES).safeParse(orderedPaths);
  if (!list.success) return { ok: false, error: 'Invalid slide order.' };

  const supabase = await createClient();
  const banners = await currentBanners(supabase);
  const current = banners[v.data];

  const unique: string[] = [];
  for (const p of list.data) {
    if (!validPathFor(v.data, p) || !current.includes(p)) return { ok: false, error: 'Slide list contains an unknown file.' };
    if (!unique.includes(p)) unique.push(p);
  }
  if (unique.length !== current.length) return { ok: false, error: 'All existing slides must be included.' };

  const { error } = await writeBanners(supabase, { ...banners, [v.data]: unique });
  if (error) return { ok: false, error: error.message };

  revalidatePath('/admin/products/banners');
  revalidatePath('/');
  return { ok: true };
}

/** Removes one slide from a brand view and deletes its object from Storage. */
export async function removeHeroBannerSlide(view: unknown, path: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const v = viewSchema.safeParse(view);
  if (!v.success) return { ok: false, error: 'Unknown banner.' };
  if (!validPathFor(v.data, path)) return { ok: false, error: 'Invalid slide path.' };

  const supabase = await createClient();
  const banners = await currentBanners(supabase);
  const remaining = banners[v.data].filter((p) => p !== path);
  const { error } = await writeBanners(supabase, { ...banners, [v.data]: remaining });
  if (error) return { ok: false, error: error.message };

  await supabase.storage.from(PRODUCT_IMAGES_BUCKET).remove([path]);
  revalidatePath('/admin/products/banners');
  revalidatePath('/');
  return { ok: true };
}

/** Removes all custom slides for a brand view and cleans up Storage objects. */
export async function removeHeroBanner(view: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const v = viewSchema.safeParse(view);
  if (!v.success) return { ok: false, error: 'Unknown banner.' };

  const supabase = await createClient();
  const banners = await currentBanners(supabase);
  const previous = banners[v.data];
  const { error } = await writeBanners(supabase, { ...banners, [v.data]: [] });
  if (error) return { ok: false, error: error.message };

  if (previous.length > 0) await supabase.storage.from(PRODUCT_IMAGES_BUCKET).remove(previous);
  revalidatePath('/admin/products/banners');
  revalidatePath('/');
  return { ok: true };
}

/** Updates auto-slide advance delay (`delayMs`) in `hero_banners`. */
export async function saveBannerDelay(delayMs: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = delaySchema.safeParse(delayMs);
  if (!parsed.success) return { ok: false, error: 'Choose an interval between 2.5s and 10s.' };

  const supabase = await createClient();
  const banners = await currentBanners(supabase);
  const { error } = await writeBanners(supabase, { ...banners, delayMs: parsed.data });
  if (error) return { ok: false, error: error.message };

  revalidatePath('/admin/products/banners');
  revalidatePath('/');
  return { ok: true };
}
