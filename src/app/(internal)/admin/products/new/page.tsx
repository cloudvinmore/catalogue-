import type { Metadata } from 'next';
import { requirePermission } from '@/lib/auth/session';
import { listCategories } from '@/lib/products';
import { ProductForm } from '../product-form';

export const metadata: Metadata = { title: 'Add product' };

export default async function NewProductPage() {
  await requirePermission('manage_products');
  const categories = await listCategories();
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <h1 className="page-title">Add product</h1>
      <ProductForm categorySuggestions={categories} signedUrls={{}} />
    </div>
  );
}
