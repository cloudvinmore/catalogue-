import 'server-only';
import { DEFAULT_BANNER_DELAY_MS, HERO_BANNERS_KEY, HERO_VIDEO_BUCKET, normalizeHeroBanners } from '@/lib/catalogue-shared';
import type { HeroSlide } from '@/lib/catalogue';
import { createAdminClient } from '@/lib/supabase/admin';
import { dealerHeroPick } from './hero-pick';
import { signDealerImages, signDealerVideos } from './media';
import type { DealerViewer } from './viewer';

/*
 * The dealer Home banner. A dealer session can read neither `app_settings` nor Storage, so the server does it with the service
 * role, and only this: the one `hero_banners` row, then signed links for the slides `dealerHeroPick` allows this firm.
 *
 * Takes the `DealerViewer`, which exists only for a signed-in dealer of an active firm (`getDealerViewer`).
 */
export async function getDealerHero(viewer: DealerViewer): Promise<{ slides: HeroSlide[]; delayMs: number }> {
  try {
    const { data, error } = await createAdminClient().from('app_settings').select('value').eq('key', HERO_BANNERS_KEY).maybeSingle();
    if (error) throw new Error(error.message);
    const banners = normalizeHeroBanners(data?.value);
    const picked = dealerHeroPick(banners, viewer.context.org.allowed_brands);
    const [images, videos] = await Promise.all([
      signDealerImages(picked.flatMap((s) => (s.kind === 'video' ? (s.posterPath ? [s.posterPath] : []) : [s.path]))),
      signDealerVideos(HERO_VIDEO_BUCKET, picked.filter((s) => s.kind === 'video').map((s) => s.path)),
    ]);
    // A file that has gone missing is left out, so there is never a broken picture.
    const slides = picked.flatMap((s): HeroSlide[] => {
      const url = s.kind === 'video' ? videos[s.path] : images[s.path];
      if (!url) return [];
      const posterUrl = s.kind === 'video' && s.posterPath ? (images[s.posterPath] ?? null) : null;
      return [{ url, kind: s.kind ?? 'image', posterUrl, w: s.w, h: s.h, fx: s.fx, fy: s.fy }];
    });
    return { slides, delayMs: banners.delayMs };
  } catch (e) {
    // Home still opens, with the brand panel in place of the banner.
    console.error('[dealer] home banner', e instanceof Error ? e.message : e);
    return { slides: [], delayMs: DEFAULT_BANNER_DELAY_MS };
  }
}
