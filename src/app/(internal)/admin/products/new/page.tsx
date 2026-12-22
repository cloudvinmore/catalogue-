import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { MEDIA_ACCESS, canAccess } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { loadEditExtras } from '@/lib/product-extras';
import { listCategories } from '@/lib/products';
import { ProductForm } from '../product-form';

export const metadata: Metadata = { title: 'Add product' };

/** One form for both: manage_products publishes directly; media-only people send it for Manager approval (039). */
export default async function NewProductPage() {
  const profile = await requirePermission(MEDIA_ACCESS);
  const direct = canAccess(profile, 'manage_products');
  const [categories, extras] = await Promise.all([listCategories(), loadEditExtras(null, direct)]);
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <div>
        <PageBackLink href="/admin/products" label="Products" />
        <h1 className="page-title">{direct ? 'Add product' : 'Submit new product'}</h1>
      </div>
      <ProductForm categorySuggestions={categories} signedUrls={{}} mode={direct ? 'direct' : 'approval'} extras={extras} />
    </div>
  );
}
