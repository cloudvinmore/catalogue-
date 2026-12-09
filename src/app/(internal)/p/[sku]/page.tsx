import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getProductDetail, getViewer, resolveSku } from '@/lib/catalogue';
import { themeForView } from '@/lib/catalogue-shared';
import { canAccess } from '@/lib/auth/permissions';
import { isDealerRole } from '@/lib/auth/roles';
import { SKU_RE } from '@/lib/qr/payload';
import { BrandThemeSync } from '@/components/brand-theme-sync';
import { ProductPage } from '@/components/product-page';

export const metadata: Metadata = { title: 'Product' };
export const dynamic = 'force-dynamic';

/**
 * QR sticker target: https://<domain>/p/<SKU>. Middleware already sent signed-out phones to
 * /login. Resolves a colour SKU (product_variants.variant_sku) or a product SKU
 * (products.sku_code) and renders the same role-aware product view as /products/[id].
 */
export default async function SkuRoute({ params, searchParams }: { params: Promise<{ sku: string }>; searchParams: Promise<{ color?: string }> }) {
  const [{ sku: raw }, { color }, viewer] = await Promise.all([params, searchParams, getViewer()]);
  if (!viewer) redirect('/login');
  if (isDealerRole(viewer.profile.role)) redirect(`/dealer/p/${encodeURIComponent(decodeURIComponent(raw))}`);
  if (!canAccess(viewer.profile, 'view_catalogue')) redirect('/?denied=1');

  // A presented screen never shows a 404 or a product outside its locked pool: it goes back to its catalogue.
  const missing: () => never = () => (viewer.present ? redirect('/catalogue') : notFound());
  const sku = decodeURIComponent(raw).trim().toUpperCase();
  if (!SKU_RE.test(sku)) missing();

  const hit = await resolveSku(viewer, sku);
  if (!hit) missing();
  const detail = await getProductDetail(viewer, hit.productId);
  if (!detail) missing();
  const theme = viewer.present ? themeForView(viewer.present.brand) : themeForView(detail.brand === 'WESTLA' ? 'WESTLA' : detail.brand === 'WONDERWOOD' ? 'WONDERWOOD' : 'BOTH');

  return (
    <>
      <BrandThemeSync theme={theme} override />
      <ProductPage viewer={viewer} detail={detail} initialSku={color?.toUpperCase() ?? hit.variantSku} />
    </>
  );
}
