import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { MEDIA_ACCESS } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { BRAND_VIEWS, HERO_BANNERS_KEY, normalizeHeroBanners, type BrandView } from '@/lib/catalogue-shared';
import { signHeroSlides } from '@/lib/catalogue';
import { BannerManager, type BannerSlideItem } from './banner-manager';

export const metadata: Metadata = { title: 'Home banners' };

/** Owner, catalogue editors and marketing (manage_media). Reads only the hero_banners key, which RLS lets every internal role read. */
export default async function HomeBannersPage() {
  await requirePermission(MEDIA_ACCESS);
  const supabase = await createClient();
  const { data } = await supabase.from('app_settings').select('value').eq('key', HERO_BANNERS_KEY).maybeSingle();

  const normalized = normalizeHeroBanners(data?.value);
  const signed = await Promise.all(BRAND_VIEWS.map((v) => signHeroSlides(normalized[v])));
  const initialSlides = Object.fromEntries(BRAND_VIEWS.map((v, i) => [v, signed[i] as BannerSlideItem[]])) as Record<BrandView, BannerSlideItem[]>;

  return (
    <div className="flex flex-col gap-4 pb-24 lg:pb-10">
      <Link href="/admin/products" className="inline-flex items-center gap-1.5 self-start rounded-full py-1 pr-3 text-sm font-medium text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> Products
      </Link>
      <h1 className="page-title">Home banners</h1>
      <BannerManager initialSlides={initialSlides} initialDelayMs={normalized.delayMs} />
    </div>
  );
}
