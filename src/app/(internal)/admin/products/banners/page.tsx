import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { createClient } from '@/lib/supabase/server';
import { MEDIA_ACCESS } from '@/lib/auth/permissions';
import { navPlacement } from '@/lib/nav';
import { requirePermission } from '@/lib/auth/session';
import { BRAND_VIEWS, HERO_BANNERS_KEY, normalizeHeroBanners, type BrandView } from '@/lib/catalogue-shared';
import { signHeroSlides } from '@/lib/catalogue';
import { signThumbPaths } from '@/lib/products';
import { BannerManager, type BannerSlideItem } from './banner-manager';

export const metadata: Metadata = { title: 'Home banners' };

/**
 * Resolves thumbnail + live name for linked banner products using price-free public views only (`products_public` and
 * `product_variants_public`), so media-only editors never read a price column.
 */
async function loadLinkedProductThumbs(
  supabase: Awaited<ReturnType<typeof createClient>>,
  skus: string[],
): Promise<Map<string, { name: string; thumbUrl: string | null }>> {
  const out = new Map<string, { name: string; thumbUrl: string | null }>();
  if (!skus.length) return out;
  const { data: products } = await supabase.from('products_public').select('id, sku_code, name').in('sku_code', skus);
  const list = (products ?? []) as { id: string; sku_code: string; name: string }[];
  if (!list.length) return out;
  const { data: variants } = await supabase
    .from('product_variants_public')
    .select('product_id, images, is_hero, variant_sku')
    .in(
      'product_id',
      list.map((p) => p.id),
    );
  const bestPath = new Map<string, string>();
  const rows = ((variants ?? []) as { product_id: string; images: string[] | null; is_hero: boolean; variant_sku: string }[]).sort(
    (a, b) => Number(b.is_hero) - Number(a.is_hero) || a.variant_sku.localeCompare(b.variant_sku),
  );
  for (const v of rows) {
    const first = v.images?.[0];
    if (first && !bestPath.has(v.product_id)) bestPath.set(v.product_id, first);
  }
  const signed = await signThumbPaths([...bestPath.values()]);
  for (const p of list) {
    const path = bestPath.get(p.id);
    out.set(p.sku_code, { name: p.name, thumbUrl: path ? (signed[path] ?? null) : null });
  }
  return out;
}

/** Owner, catalogue editors and marketing (manage_media). Reads only the hero_banners key, which RLS lets every internal role read. */
export default async function HomeBannersPage() {
  const profile = await requirePermission(MEDIA_ACCESS);
  const supabase = await createClient();
  const { data } = await supabase.from('app_settings').select('value').eq('key', HERO_BANNERS_KEY).maybeSingle();

  const normalized = normalizeHeroBanners(data?.value);
  const linkedSkus = [...new Set(BRAND_VIEWS.flatMap((v) => normalized[v].map((s) => s.productSku).filter((sku): sku is string => Boolean(sku))))];
  const [signed, linkedThumbs] = await Promise.all([
    Promise.all(BRAND_VIEWS.map((v) => signHeroSlides(normalized[v]))),
    loadLinkedProductThumbs(supabase, linkedSkus),
  ]);
  const initialSlides = Object.fromEntries(
    BRAND_VIEWS.map((v, i) => [
      v,
      signed[i].map((slide): BannerSlideItem => {
        const info = slide.productSku ? linkedThumbs.get(slide.productSku) : undefined;
        return {
          ...slide,
          ...(info ? { productLabel: info.name, productThumbUrl: info.thumbUrl } : {}),
        };
      }),
    ]),
  ) as Record<BrandView, BannerSlideItem[]>;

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
