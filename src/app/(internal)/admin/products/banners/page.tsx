import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { requirePermission } from '@/lib/auth/session';
import { BRAND_VIEWS, HERO_BANNERS_KEY, normalizeHeroBanners, type BrandView } from '@/lib/catalogue-shared';
import { signImagePaths } from '@/lib/products';
import { BannerManager, type BannerSlideItem } from './banner-manager';

export const metadata: Metadata = { title: 'Home banners' };

/** Owner and catalogue editors (manage_products). Reads only the hero_banners key, which RLS lets every internal role read. */
export default async function HomeBannersPage() {
  await requirePermission('manage_products');
  const supabase = await createClient();
  const { data } = await supabase.from('app_settings').select('value').eq('key', HERO_BANNERS_KEY).maybeSingle();

  const normalized = normalizeHeroBanners(data?.value);
  const allPaths = BRAND_VIEWS.flatMap((v) => normalized[v]);
  const urls = allPaths.length ? await signImagePaths(allPaths) : {};

  const initialSlides = Object.fromEntries(
    BRAND_VIEWS.map((v) => [
      v,
      normalized[v]
        .map((path): BannerSlideItem | null => {
          const url = urls[path];
          return url ? { path, url } : null;
        })
        .filter((item): item is BannerSlideItem => item !== null),
    ]),
  ) as Record<BrandView, BannerSlideItem[]>;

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
