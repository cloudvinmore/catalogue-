import type { Metadata } from 'next';
import { listCategories } from '@/lib/products';
import { ProductForm } from '../product-form';

export const metadata: Metadata = { title: 'Add product' };

export default async function NewProductPage() {
  const categories = await listCategories();
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-bold">Add product</h1>
      <ProductForm categorySuggestions={categories} signedUrls={{}} />
    </div>
  );
}
