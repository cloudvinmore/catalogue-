import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { requirePermission } from '@/lib/auth/session';
import { BRAND_VIEWS, HERO_BANNERS_KEY, HERO_BANNER_PATH_RE, type HeroBannerPaths } from '@/lib/catalogue-shared';
import { signImagePaths } from '@/lib/products';
import { BannerManager, type BannerState } from './banner-manager';

export const metadata: Metadata = { title: 'Home banners' };

/** Owner and catalogue editors (manage_products). Reads only the hero_banners key, which RLS lets every internal role read. */
export default async function HomeBannersPage() {
  await requirePermission('manage_products');
  const supabase = await createClient();
  const { data } = await supabase.from('app_settings').select('value').eq('key', HERO_BANNERS_KEY).maybeSingle();

  // Stored paths -> signed URLs for the previews (only paths this feature wrote are ever signed).
  const paths = (data?.value ?? {}) as HeroBannerPaths;
  const valid = BRAND_VIEWS.map((v) => paths[v]).filter((p): p is string => typeof p === 'string' && HERO_BANNER_PATH_RE.test(p));
  const urls = valid.length ? await signImagePaths(valid) : {};
  const banners = Object.fromEntries(BRAND_VIEWS.map((v) => [v, { url: paths[v] ? urls[paths[v]!] ?? null : null }])) as BannerState;

  return (
    <div className="flex flex-col gap-4">
      <Link href="/admin/products" className="inline-flex items-center gap-1.5 self-start rounded-full py-1 pr-3 text-sm font-medium text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> Products
      </Link>
      <h1 className="page-title">Home banners</h1>
      <BannerManager initial={banners} />
    </div>
  );
}
