import 'server-only';
import { cachedSignedUrls, type MediaBucket } from '@/lib/signed-url-cache';
import { createAdminClient } from '@/lib/supabase/admin';

/*
 * Photos and banners for dealers. A dealer session has NO Storage access (030), so the server signs with the service role.
 *
 * RULE: pass only paths already checked against this firm for THIS request. Three sources, no others: paths that came back from
 * `dealer_products` / `dealer_variants`, read with the dealer's own session (`catalogue.ts`; those views are the access check),
 * product videos, guides and shade photos that came back from `dealer_product_extras` (`lib/product-extras.ts`),
 * and Home banner paths that `dealerHeroPick` allows for the firm's brands (`hero.ts`). Never a path from a client or a URL.
 *
 * Same shared cache as the staff screens (signed-url-cache.ts), so a photo keeps one URL and a phone downloads it once. A link
 * already handed out keeps working for up to 6 hours, even after a firm's access ends.
 */
const sign = (bucket: MediaBucket, paths: string[]) =>
  cachedSignedUrls(bucket, paths, async (missing, expiresIn) => {
    const { data, error } = await createAdminClient().storage.from(bucket).createSignedUrls(missing, expiresIn);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const signDealerImages = (paths: string[]) => sign('product-images', paths);
export const signDealerVideos = (paths: string[]) => sign('hero-videos', paths);
/** Product video and assembly guide (057). The bucket has no dealer policy at all. */
export const signDealerFiles = (paths: string[]) => sign('product-files', paths);
