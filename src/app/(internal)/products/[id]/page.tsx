import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { getProductDetail, getViewer, lockedBrandView } from '@/lib/catalogue';
import { themeForView } from '@/lib/catalogue-shared';
import { canAccess } from '@/lib/auth/permissions';
import { BrandThemeSync } from '@/components/brand-theme-sync';
import { ProductPage } from '@/components/product-page';

export const metadata: Metadata = { title: 'Product' };
export const dynamic = 'force-dynamic';

export default async function ProductRoute({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ color?: string }>;
}) {
  const [{ id }, { color }, viewer] = await Promise.all([params, searchParams, getViewer()]);
  if (!viewer) redirect('/login');
  if (!canAccess(viewer.profile, 'view_catalogue')) redirect('/?denied=1');
  // A locked screen (open customer visit, Present mode) never shows a 404 or a product outside its catalogue: it goes back to it.
  const locked = lockedBrandView(viewer);
  const missing: () => never = () => (locked ? redirect(locked === 'PROMO' ? '/promotions' : '/catalogue') : notFound());
  if (!z.string().uuid().safeParse(id).success) missing();

  const detail = await getProductDetail(viewer, id);
  if (!detail) missing();
  const theme = themeForView(locked && (locked !== 'BOTH' || viewer.present) ? locked : detail.brand);
  return (
    <>
      <BrandThemeSync theme={theme} override />
      <ProductPage viewer={viewer} detail={detail} initialSku={color?.toUpperCase() ?? null} />
    </>
  );
}
