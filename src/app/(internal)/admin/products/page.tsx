import type { Metadata } from 'next';
import Link from 'next/link';
import { FileUp, PackageOpen, Plus } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { requirePermission } from '@/lib/auth/session';
import { MEDIA_ACCESS, canAccess } from '@/lib/auth/permissions';
import { navPlacement } from '@/lib/nav';
import { buttonVariants } from '@/components/ui/button';
import { loadProductRows } from './product-list-rows';
import { ProductsManagerView } from './products-manager-view';

export const metadata: Metadata = { title: 'Products' };
export const dynamic = 'force-dynamic';

/**
 * Owner and catalogue editors (manage_products, which always comes with dealer price) get everything. Graphics (manage_media
 * only) gets a price-free list, the photo editor and "New product draft": no import and no prices of any kind.
 */
export default async function ProductsPage() {
  const profile = await requirePermission(MEDIA_ACCESS);
  const full = canAccess(profile, 'manage_products');
  // The owner reaches Bulk import from the admin tabs (phones, tablets) and the sidebar (desktop); a catalogue editor only from here.
  const showImport = full && profile.role !== 'super_admin';
  const rows = await loadProductRows(full);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="page-title">Products</h1>
        <div className="flex flex-wrap gap-2">
          {/* Graphics have Banners as a dock tab: no second way to it here. */}
          {navPlacement(profile, '/admin/products/banners') === 'bar' ? null : (
            <Link href="/admin/products/banners" className={buttonVariants({ variant: 'outline' })}>
              Home banners
            </Link>
          )}
          {/* Graphics have no menu link to the studio; everyone else reaches it from the top bar. */}
          {navPlacement(profile, '/admin/qr-studio') === null ? (
            <Link href="/admin/qr-studio" className={buttonVariants({ variant: 'outline' })}>
              QR stickers
            </Link>
          ) : null}
          {showImport ? (
            <Link href="/admin/products/import" className={buttonVariants({ variant: 'outline' })}>
              Bulk import
            </Link>
          ) : null}
          <Link href={full ? '/admin/products/new' : '/admin/products/draft'} className={buttonVariants()}>
            <Plus /> {full ? 'Add product' : 'New product draft'}
          </Link>
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          icon={<PackageOpen />}
          title="No products yet"
          actions={
            full ? (
              <>
                <Link href="/admin/products/new" className={buttonVariants()}>
                  <Plus aria-hidden /> Add a product
                </Link>
                <Link href="/admin/products/import" className={buttonVariants({ variant: 'outline' })}>
                  <FileUp aria-hidden /> Import from Excel
                </Link>
              </>
            ) : (
              <Link href="/admin/products/draft" className={buttonVariants()}>
                <Plus aria-hidden /> New product draft
              </Link>
            )
          }
        >
          {full ? 'Add one at a time, or upload the Excel template to add many at once.' : 'Start a draft with photos and details; a manager adds the price.'}
        </EmptyState>
      ) : (
        <ProductsManagerView rows={rows} full={full} />
      )}
    </div>
  );
}
