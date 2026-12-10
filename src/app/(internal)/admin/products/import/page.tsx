import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { requirePermission } from '@/lib/auth/session';
import { ImportView } from './import-view';

export const metadata: Metadata = { title: 'Bulk import' };

export default async function ImportPage() {
  await requirePermission('manage_products');
  return (
    <div className="flex flex-col gap-4">
      <div>
        <PageBackLink href="/admin/products" label="Products" />
        <h1 className="page-title">Bulk import from Excel</h1>
        <p className="mt-1.5 text-pretty max-w-prose text-sm text-muted">
          One row per colour. Rows with the same SKU code become one product with several colours. Importing a SKU that already exists
          updates it and keeps its photos. Add photos afterwards from each product page.
        </p>
      </div>
      <ImportView />
    </div>
  );
}
