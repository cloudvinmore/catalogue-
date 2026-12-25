'use server';

import { removeMedia } from '@/lib/storage-urls';
import { revalidatePath, revalidateTag } from 'next/cache';
import { z } from 'zod';
import { HERO_BANNERS_CACHE_TAG } from '@/lib/global-cache';
import { MEDIA_ACCESS } from '@/lib/auth/permissions';
import { authorizePermission } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PRODUCT_IMAGES_BUCKET } from '@/lib/products';
import {
  BRAND_VIEWS,
  HERO_BANNERS_KEY,
  HERO_PRODUCT_LABEL_MAX,
  HERO_VIDEO_BUCKET,
  isHeroSlidePath,
  type HeroSlideMeta,
  MAX_BANNER_DELAY_MS,
  MAX_HERO_SLIDES,
  MIN_BANNER_DELAY_MS,
  BRAND_VIEW_LABEL,
  brandsForView,
  normalizeHeroBanners,
  type BrandView,
  type HeroBannerPaths,
  type NormalizedHeroBanners,
} from '@/lib/catalogue-shared';
import { heroFocusSchema, heroProductSchema, heroSlideSchema } from '@/lib/validation/hero';
import type { ActionResult } from '@/lib/utils';
import { dbMessage } from '@/lib/db-messages';

/*
 * Home hero banners: up to 6 optional slides per catalogue view + auto-slide delay (`delayMs`),
 * stored in app_settings.hero_banners. manage_media, manage_products and the owner only;
 * RLS (migration 013) lets them write ONLY this key of app_settings.
 */

const viewSchema = z.enum(BRAND_VIEWS);
const delaySchema = z.number().int().min(MIN_BANNER_DELAY_MS).max(MAX_BANNER_DELAY_MS);

function validPathFor(view: BrandView, path: unknown): path is string {
  return isHeroSlidePath(path) && path.startsWith(`banners/${view.toLowerCase()}-`);
}

/** Deletes a slide's stored files: an image from product-images, or a video from hero-videos plus its poster. */
async function removeSlideFiles(supabase: Awaited<ReturnType<typeof createClient>>, slides: Pick<HeroSlideMeta, 'path' | 'kind' | 'posterPath'>[]) {
  const videos = slides.filter((s) => s.kind === 'video').map((s) => s.path);
  const images = slides.flatMap((s) => (s.kind === 'video' ? (s.posterPath ? [s.posterPath] : []) : [s.path]));
  await Promise.all([
    images.length ? removeMedia(supabase, PRODUCT_IMAGES_BUCKET, images) : null,
    videos.length ? removeMedia(supabase, HERO_VIDEO_BUCKET, videos) : null,
  ]);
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

function refreshBanners() {
  revalidateTag(HERO_BANNERS_CACHE_TAG);
  revalidatePath('/admin/products/banners');
  revalidatePath('/');
}

/**
 * Appends a newly uploaded slide (max 6 per view) with its size and focal point: a WebP image (`banners/<view>-<stamp>.webp`)
 * or a looping MP4 / WebM video in hero-videos with its WebP poster.
 */
export async function saveHeroBanner(view: unknown, slide: unknown): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const v = viewSchema.safeParse(view);
  if (!v.success) return { ok: false, error: 'This banner could not be found. Refresh the page and try again.' };
  const parsed = heroSlideSchema.safeParse(slide);
  if (!parsed.success || !validPathFor(v.data, parsed.data.path) || (parsed.data.kind === 'video' && !validPathFor(v.data, parsed.data.posterPath))) {
    return { ok: false, error: 'That file is not valid. Use a photo or video between 100 and 12000 px, not thinner than 1:4 or wider than 6:1.' };
  }
  const meta: HeroSlideMeta = parsed.data;
  const { path } = meta;

  const supabase = await createClient();
  const banners = await currentBanners(supabase);
  const existing = banners[v.data];
  if (existing.some((s) => s.path === path)) return { ok: true };
  if (existing.length >= MAX_HERO_SLIDES) {
    await removeSlideFiles(supabase, [meta]);
    return { ok: false, error: `Maximum ${MAX_HERO_SLIDES} slides per brand.` };
  }

  const next: NormalizedHeroBanners = { ...banners, [v.data]: [...existing, meta] };
  const { error } = await writeBanners(supabase, next);
  if (error) {
    await removeSlideFiles(supabase, [meta]); // avoid orphaned upload on DB failure
    return { ok: false, error: dbMessage(error) };
  }

  refreshBanners();
  return { ok: true };
}

/**
 * Swaps one image slide for its re-framed copy (the banner studio's Edit): same place in the order, the new file's size, the focal
 * point back in the middle (the framing was just chosen in the studio), its product link kept. Images only: a video keeps its focal pin. The old file is
 * deleted only after the new list is written; on any refusal the new upload is deleted instead, so nothing is left orphaned.
 */
export async function replaceHeroBannerSlide(view: unknown, oldPath: unknown, slide: unknown): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const v = viewSchema.safeParse(view);
  if (!v.success) return { ok: false, error: 'This banner could not be found. Refresh the page and try again.' };
  const parsed = heroSlideSchema.safeParse(slide);
  const supabase = await createClient();
  if (!parsed.success || parsed.data.kind === 'video' || !validPathFor(v.data, parsed.data.path) || !validPathFor(v.data, oldPath) || parsed.data.path === oldPath) {
    if (parsed.success && validPathFor(v.data, parsed.data.path) && parsed.data.kind !== 'video') await removeSlideFiles(supabase, [parsed.data]);
    return { ok: false, error: 'That photo is not valid. Please choose another.' };
  }
  const { path, w, h } = parsed.data;
  const meta: HeroSlideMeta = { path, w, h, fx: 50, fy: 50 };

  const banners = await currentBanners(supabase);
  const at = banners[v.data].findIndex((s) => s.path === oldPath);
  if (at < 0 || banners[v.data][at].kind === 'video') {
    await removeSlideFiles(supabase, [meta]);
    return { ok: false, error: 'That slide is no longer there. Reload the page.' };
  }
  const old = banners[v.data][at];
  const kept: HeroSlideMeta = {
    ...meta,
    ...(old.productSku ? { productSku: old.productSku, productLabel: old.productLabel } : {}),
    ...(old.linkTarget ? { linkTarget: old.linkTarget } : {}),
  };
  const slides = banners[v.data].map((s, i) => (i === at ? kept : s));
  const { error } = await writeBanners(supabase, { ...banners, [v.data]: slides });
  if (error) {
    await removeSlideFiles(supabase, [meta]);
    return { ok: false, error: dbMessage(error) };
  }

  await removeSlideFiles(supabase, [old]);
  refreshBanners();
  return { ok: true };
}

/** Updates slide ordering for a single catalogue view without changing stored files. */
export async function reorderHeroBanners(view: unknown, orderedPaths: unknown): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const v = viewSchema.safeParse(view);
  if (!v.success) return { ok: false, error: 'This banner could not be found. Refresh the page and try again.' };
  const list = z.array(z.string()).max(MAX_HERO_SLIDES).safeParse(orderedPaths);
  if (!list.success) return { ok: false, error: 'Unable to process this request. Please try again.' };

  const supabase = await createClient();
  const banners = await currentBanners(supabase);
  const current = banners[v.data];

  const unique: HeroSlideMeta[] = [];
  for (const p of list.data) {
    const found = current.find((s) => s.path === p);
    if (!validPathFor(v.data, p) || !found) return { ok: false, error: 'Slide list contains an unknown file.' };
    if (!unique.includes(found)) unique.push(found);
  }
  if (unique.length !== current.length) return { ok: false, error: 'All existing slides must be included.' };

  const { error } = await writeBanners(supabase, { ...banners, [v.data]: unique });
  if (error) return { ok: false, error: dbMessage(error) };

  refreshBanners();
  return { ok: true };
}

/** Removes one slide from a brand view and deletes its object from Storage. */
export async function removeHeroBannerSlide(view: unknown, path: unknown): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const v = viewSchema.safeParse(view);
  if (!v.success) return { ok: false, error: 'This banner could not be found. Refresh the page and try again.' };
  if (!validPathFor(v.data, path)) return { ok: false, error: 'Unable to process this request. Please try again.' };

  const supabase = await createClient();
  const banners = await currentBanners(supabase);
  const removed = banners[v.data].filter((s) => s.path === path);
  const remaining = banners[v.data].filter((s) => s.path !== path);
  const { error } = await writeBanners(supabase, { ...banners, [v.data]: remaining });
  if (error) return { ok: false, error: dbMessage(error) };

  await removeSlideFiles(supabase, removed.length ? removed : [{ path }]);
  refreshBanners();
  return { ok: true };
}

/** Removes all custom slides for a brand view and cleans up Storage objects. */
export async function removeHeroBanner(view: unknown): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const v = viewSchema.safeParse(view);
  if (!v.success) return { ok: false, error: 'This banner could not be found. Refresh the page and try again.' };

  const supabase = await createClient();
  const banners = await currentBanners(supabase);
  const previous = banners[v.data];
  const { error } = await writeBanners(supabase, { ...banners, [v.data]: [] });
  if (error) return { ok: false, error: dbMessage(error) };

  if (previous.length > 0) await removeSlideFiles(supabase, previous);
  refreshBanners();
  return { ok: true };
}

/** Moves the focal point: the part of the photo that stays in view when a screen crops it. */
export async function setBannerFocus(view: unknown, path: unknown, fx: unknown, fy: unknown): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const v = viewSchema.safeParse(view);
  const parsed = heroFocusSchema.safeParse({ path, fx, fy });
  if (!v.success || !parsed.success || !validPathFor(v.data, parsed.data.path)) return { ok: false, error: 'Unable to process this request. Please try again.' };

  const supabase = await createClient();
  const banners = await currentBanners(supabase);
  if (!banners[v.data].some((s) => s.path === parsed.data.path)) return { ok: false, error: 'That slide is no longer there.' };
  const slides = banners[v.data].map((s) => (s.path === parsed.data.path ? { ...s, fx: parsed.data.fx, fy: parsed.data.fy } : s));
  const { error } = await writeBanners(supabase, { ...banners, [v.data]: slides });
  if (error) return { ok: false, error: dbMessage(error) };

  refreshBanners();
  return { ok: true };
}

/**
 * Sets what tapping a slide opens: the slide's own brand catalogue (`target: 'brand'`), the Promotions catalogue
 * (`target: 'promotions'`), or a specific product (`target: 'product'` with `sku`). Uses the price-free `products_public` view.
 */
export async function setBannerProduct(input: unknown): Promise<ActionResult<{ productSku?: string; productLabel?: string; linkTarget?: 'promotions' }>> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const parsed = heroProductSchema.safeParse(input);
  if (!parsed.success || !validPathFor(parsed.data.view, parsed.data.path)) return { ok: false, error: 'Unable to process this request. Please try again.' };
  const { view, path, sku, target } = parsed.data;

  const resolvedTarget = target ?? (sku ? 'product' : 'brand');
  const supabase = await createClient();
  let link: Pick<HeroSlideMeta, 'productSku' | 'productLabel' | 'linkTarget'> = {};
  if (resolvedTarget === 'promotions') {
    link = { linkTarget: 'promotions' };
  } else if (resolvedTarget === 'product') {
    if (!sku) return { ok: false, error: 'Choose a product to link to this slide.' };
    let res = await supabase.from('products_public').select('sku_code, name, brand, is_promo').eq('sku_code', sku).maybeSingle();
    if (res.error && (res.error.code === '42703' || res.error.code === 'PGRST204')) {
      res = (await supabase.from('products_public').select('sku_code, name, brand').eq('sku_code', sku).maybeSingle()) as typeof res;
    }
    if (res.error) return { ok: false, error: dbMessage(res.error) };
    const data = res.data as { sku_code: string; name: string; brand: string; is_promo?: boolean } | null;
    if (!data) return { ok: false, error: 'That product is not in the catalogue at present. Choose another.' };
    if (view === 'PROMO') {
      if (data.is_promo !== true) return { ok: false, error: 'Choose a Promotions product for this banner.' };
    } else if (!brandsForView(view).includes(data.brand as never)) {
      return { ok: false, error: `Choose a ${BRAND_VIEW_LABEL[view]} product for this banner.` };
    }
    link = { productSku: data.sku_code, productLabel: String(data.name).slice(0, HERO_PRODUCT_LABEL_MAX) };
  }

  const banners = await currentBanners(supabase);
  if (!banners[view].some((s) => s.path === path)) return { ok: false, error: 'That slide is no longer there. Reload the page.' };
  const slides = banners[view].map((s) => {
    if (s.path !== path) return s;
    const rest = { ...s };
    delete rest.productSku;
    delete rest.productLabel;
    delete rest.linkTarget;
    return { ...rest, ...link };
  });
  const { error } = await writeBanners(supabase, { ...banners, [view]: slides });
  if (error) return { ok: false, error: dbMessage(error) };

  refreshBanners();
  return { ok: true, data: link };
}

/** Updates auto-slide advance delay (`delayMs`) in `hero_banners`. */
export async function saveBannerDelay(delayMs: unknown): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const parsed = delaySchema.safeParse(delayMs);
  if (!parsed.success) return { ok: false, error: 'Choose an interval between 2.5s and 10s.' };

  const supabase = await createClient();
  const banners = await currentBanners(supabase);
  const { error } = await writeBanners(supabase, { ...banners, delayMs: parsed.data });
  if (error) return { ok: false, error: dbMessage(error) };

  refreshBanners();
  return { ok: true };
}
