import 'server-only';
import { BRAND_VIEW_LABEL, bannerBrand, DEFAULT_BANNER_DELAY_MS, HERO_BANNERS_KEY, brandSlug, normalizeHeroBanners, type HeroSlideMeta } from '@/lib/catalogue-shared';
import type { HeroSlide } from '@/lib/catalogue';
import { bannerSizes } from '@/lib/banner-sizes';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { HERO_BANNERS_CACHE_TAG, sharedSetting } from '@/lib/global-cache';
import { dealerHeroPick } from './hero-pick';
import { signDealerBanners, signDealerImages, signDealerVideos } from './media';
import type { DealerViewer } from './viewer';

/**
 * Where each slide's tap goes for THIS dealer. A linked product counts only when the dealer's own view returns it (their brands and
 * every catalogue access rule of 055 are inside that view, read with their session); otherwise the slide opens the catalogue: its own
 * brand's when the firm carries more than one, else the whole one (no link here). Names only, never a price.
 */
async function dealerLinks(picked: HeroSlideMeta[], viewer: DealerViewer): Promise<(HeroSlide['link'] | undefined)[]> {
  const skus = [...new Set(picked.flatMap((s) => (s.productSku ? [s.productSku] : [])))];
  const { data } = skus.length ? await (await createClient()).from('dealer_products').select('sku_code, name').in('sku_code', skus) : { data: [] };
  const names = new Map(((data ?? []) as { sku_code: string; name: string }[]).map((p) => [p.sku_code, p.name]));
  return picked.map((s) => {
    const name = s.productSku ? names.get(s.productSku) : undefined;
    if (name) return { href: `/dealer/p/${encodeURIComponent(s.productSku!)}`, label: `View ${name}` };
    const brand = bannerBrand(s.path);
    if (!brand || brand === 'BOTH' || viewer.visibleBrands.length < 2) return undefined;
    return { href: `/dealer/catalogue?brand=${brandSlug(brand)}`, label: `Open the ${BRAND_VIEW_LABEL[brand]} catalogue` };
  });
}

/*
 * The dealer Home banner. A dealer session can read neither `app_settings` nor Storage, so the server does it with the service
 * role, and only this: the one `hero_banners` row, then signed links for the slides `dealerHeroPick` allows this firm.
 *
 * Takes the `DealerViewer`, which exists only for a signed-in dealer of an active firm (`getDealerViewer`).
 */
export async function getDealerHero(viewer: DealerViewer): Promise<{ slides: HeroSlide[]; delayMs: number }> {
  try {
    const raw = await sharedSetting(HERO_BANNERS_KEY, HERO_BANNERS_CACHE_TAG, () =>
      createAdminClient().from('app_settings').select('value').eq('key', HERO_BANNERS_KEY).maybeSingle(),
    );
    const banners = normalizeHeroBanners(raw);
    const picked = dealerHeroPick(banners, viewer.visibleBrands);
    const [images, videos, links, sizes] = await Promise.all([
      signDealerImages(picked.flatMap((s) => (s.kind === 'video' ? (s.posterPath ? [s.posterPath] : []) : [s.path]))),
      signDealerVideos(picked.filter((s) => s.kind === 'video').map((s) => s.path)),
      dealerLinks(picked, viewer),
      bannerSizes(picked, signDealerBanners),
    ]);
    // A file that has gone missing is left out, so there is never a broken picture.
    const slides = picked.flatMap((s, i): HeroSlide[] => {
      const url = s.kind === 'video' ? videos[s.path] : images[s.path];
      if (!url) return [];
      const posterUrl = s.kind === 'video' && s.posterPath ? (images[s.posterPath] ?? null) : null;
      return [{ url, kind: s.kind ?? 'image', posterUrl, w: s.w, h: s.h, fx: s.fx, fy: s.fy, ...sizes[i], ...(links[i] ? { link: links[i] } : {}) }];
    });
    return { slides, delayMs: banners.delayMs };
  } catch (e) {
    // Home still opens, with the brand panel in place of the banner.
    console.error('[dealer] home banner', e instanceof Error ? e.message : e);
    return { slides: [], delayMs: DEFAULT_BANNER_DELAY_MS };
  }
}
