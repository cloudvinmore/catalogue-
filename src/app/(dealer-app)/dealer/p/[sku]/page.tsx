import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DealerProductView } from '@/components/dealer/product-view';
import { getDealerProduct, resolveDealerSku } from '@/lib/dealer/catalogue';
import { getDealerViewer } from '@/lib/dealer/viewer';
import { SKU_RE } from '@/lib/qr/payload';

export const metadata: Metadata = { title: 'Product' };

/** Sticker target for dealers. A colour or product code outside this firm's catalogue is simply not found. */
export default async function DealerSkuPage({ params, searchParams }: { params: Promise<{ sku: string }>; searchParams: Promise<{ color?: string }> }) {
  const [{ sku: raw }, { color }, viewer] = await Promise.all([params, searchParams, getDealerViewer()]);
  if (!viewer) return null;
  const sku = decodeURIComponent(raw).trim().toUpperCase();
  if (!SKU_RE.test(sku)) notFound();
  const hit = await resolveDealerSku(sku);
  if (!hit) notFound();
  const product = await getDealerProduct(viewer, hit.productId);
  if (!product) notFound();
  return <DealerProductView viewer={viewer} product={product} initialSku={color?.toUpperCase() ?? hit.variantSku} />;
}
