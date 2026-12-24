import 'server-only';
import { cachedSignedUrls, type MediaBucket } from '@/lib/signed-url-cache';
import type { ImagePreset } from '@/lib/image-presets';
import { createAdminClient } from '@/lib/supabase/admin';

/*
 * Photos and banners for dealers. A dealer session has NO Storage access (030), so the server signs with the service role.
 *
 * RULE: pass only paths already checked against this firm for THIS request. Three sources, no others: paths that came back from
 * `dealer_products` / `dealer_variants`, read with the dealer's own session (`catalogue.ts`; those views are the access check),
 * product videos, guides and shade photos that came back from `dealer_product_extras`, and 3D models from `dealer_product_models`
 * (`lib/product-extras.ts`),
 * and Home banner paths that `dealerHeroPick` allows for the firm's brands (`hero.ts`). Never a path from a client or a URL.
 *
 * Same shared cache as the staff screens (signed-url-cache.ts), so a photo keeps one URL and a phone downloads it once. A link
 * already handed out keeps working for up to 12 hours, even after a firm's access ends.
 */
const sign = async (bucket: MediaBucket, paths: string[], opts?: { preset?: ImagePreset }): Promise<Record<string, string>> =>
  paths.some(Boolean) ? cachedSignedUrls(bucket, paths, createAdminClient().storage.from(bucket), opts) : {};

export const signDealerImages = (paths: string[]) => sign('product-images', paths);
/** The same photos for list tiles and thumbnails: smaller files once SUPABASE_IMAGE_TRANSFORMS is on, the ordinary link until then. */
export const signDealerThumbs = (paths: string[]) => sign('product-images', paths, { preset: 'thumb' });
/** Smaller copies of Home banners, for paths `dealerHeroPick` already allowed. */
export const signDealerBanners = (paths: string[], preset: ImagePreset) => sign('product-images', paths, { preset });
export const signDealerVideos = (paths: string[]) => sign('hero-videos', paths);
/** Product video, assembly guide (057) and 3D model (064). The bucket has no dealer policy at all. */
export const signDealerFiles = (paths: string[]) => sign('product-files', paths);
