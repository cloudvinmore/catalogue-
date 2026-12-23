import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { createClient } from '@/lib/supabase/server';
import { MEDIA_ACCESS } from '@/lib/auth/permissions';
import { navPlacement } from '@/lib/nav';
import { requirePermission } from '@/lib/auth/session';
import { BRAND_VIEWS, HERO_BANNERS_KEY, normalizeHeroBanners, type BrandView } from '@/lib/catalogue-shared';
import { signHeroSlides } from '@/lib/catalogue';
import { BannerManager, type BannerSlideItem } from './banner-manager';

export const metadata: Metadata = { title: 'Home banners' };

/** Owner, catalogue editors and marketing (manage_media). Reads only the hero_banners key, which RLS lets every internal role read. */
export default async function HomeBannersPage() {
  const profile = await requirePermission(MEDIA_ACCESS);
  const supabase = await createClient();
  const { data } = await supabase.from('app_settings').select('value').eq('key', HERO_BANNERS_KEY).maybeSingle();

  const normalized = normalizeHeroBanners(data?.value);
  const signed = await Promise.all(BRAND_VIEWS.map((v) => signHeroSlides(normalized[v])));
  const initialSlides = Object.fromEntries(BRAND_VIEWS.map((v, i) => [v, signed[i] as BannerSlideItem[]])) as Record<BrandView, BannerSlideItem[]>;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 pb-24 lg:pb-10">
      <div>
        {/* Whoever has Banners in the dock is at the top level here: no way back to a page they did not come from. */}
        {navPlacement(profile, '/admin/products/banners') === 'bar' ? null : <PageBackLink href="/admin/products" label="Products" />}
        <h1 className="page-title">Home banners</h1>
      </div>
      <BannerManager initialSlides={initialSlides} initialDelayMs={normalized.delayMs} />
    </div>
  );
}
