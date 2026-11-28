import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { getProductDetail, getViewer } from '@/lib/catalogue';
import { ProductPage } from '@/components/product-page';

export const metadata: Metadata = { title: 'Product' };

export default async function ProductRoute({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ color?: string }>;
}) {
  const [{ id }, { color }, viewer] = await Promise.all([params, searchParams, getViewer()]);
  if (!viewer) redirect('/login');
  if (!z.string().uuid().safeParse(id).success) notFound();

  const detail = await getProductDetail(viewer, id);
  if (!detail) notFound();
  return <ProductPage viewer={viewer} detail={detail} initialSku={color?.toUpperCase() ?? null} />;
}
