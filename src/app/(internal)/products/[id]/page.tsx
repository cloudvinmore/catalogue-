import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { getProductDetail, getViewer } from '@/lib/catalogue';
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
  // A presented screen never shows a 404 or a product outside its locked pool: it goes back to its catalogue.
  const missing: () => never = () => (viewer.present ? redirect('/catalogue') : notFound());
  if (!z.string().uuid().safeParse(id).success) missing();

  const detail = await getProductDetail(viewer, id);
  if (!detail) missing();
  const theme = viewer.present ? themeForView(viewer.present.brand) : themeForView(detail.brand === 'WESTLA' ? 'WESTLA' : detail.brand === 'WONDERWOOD' ? 'WONDERWOOD' : 'BOTH');
  return (
    <>
      <BrandThemeSync theme={theme} override />
      <ProductPage viewer={viewer} detail={detail} initialSku={color?.toUpperCase() ?? null} />
    </>
  );
}
