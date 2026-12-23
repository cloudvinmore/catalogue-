import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { Alert } from '@/components/ui/card';
import { requirePermission } from '@/lib/auth/session';
import { loadShadeLibrary } from '@/lib/product-extras';
import { ShadeManager } from './shade-manager';

export const metadata: Metadata = { title: 'Made-to-order colours' };
export const dynamic = 'force-dynamic';

export default async function ShadesPage() {
  await requirePermission('manage_products');
  const shades = await loadShadeLibrary();
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 pb-24 lg:pb-10">
      <PageBackLink href="/admin/products" label="Products" className="mb-0" />
      {shades ? (
        <ShadeManager shades={shades} />
      ) : (
        <>
          <h1 className="page-title">Made-to-order colours</h1>
          <Alert>This feature is awaiting a system update. Contact technical support.</Alert>
        </>
      )}
    </div>
  );
}
