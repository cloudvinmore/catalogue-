import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DealerProductView } from '@/components/dealer/product-view';
import { getDealerProduct } from '@/lib/dealer/catalogue';
import { getDealerViewer } from '@/lib/dealer/viewer';

export const metadata: Metadata = { title: 'Product' };

export default async function DealerProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ color?: string }> }) {
  const [{ id }, { color }, viewer] = await Promise.all([params, searchParams, getDealerViewer()]);
  if (!viewer) return null;
  const product = await getDealerProduct(viewer, id);
  if (!product) notFound();
  return <DealerProductView viewer={viewer} product={product} initialSku={color?.toUpperCase() ?? null} />;
}
