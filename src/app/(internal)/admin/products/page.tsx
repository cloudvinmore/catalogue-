import type { Metadata } from 'next';
import Link from '@/components/app-link';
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
 * Owner and catalogue editors (manage_products, which always comes with dealer price) get everything. Media-only people
 * (Graphics, Digital Marketing) get a price-free list, the photo editor, "Submit new product" and the bulk sheet (051). All of
 * it waits for a Manager before it is live (039): no direct publishing.
 */
export default async function ProductsPage() {
  const profile = await requirePermission(MEDIA_ACCESS);
  const full = canAccess(profile, 'manage_products');
  // The owner reaches the bulk sheet from the admin tabs (phones, tablets) and the sidebar (desktop); everyone else only from here.
  const showImport = profile.role !== 'super_admin';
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
              {full ? 'Bulk import / update' : 'Bulk submit'}
            </Link>
          ) : null}
          <Link href="/admin/products/new" className={buttonVariants()}>
            <Plus aria-hidden /> {full ? 'Add product' : 'Submit new product'}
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
              <>
                <Link href="/admin/products/new" className={buttonVariants()}>
                  <Plus aria-hidden /> Submit new product
                </Link>
                <Link href="/admin/products/import" className={buttonVariants({ variant: 'outline' })}>
                  <FileUp aria-hidden /> Bulk submit from Excel
                </Link>
              </>
            )
          }
        >
          {full ? 'Add one at a time, or upload the Excel template to add many at once.' : 'Add the photos, details and prices; a Manager approves it before it shows in the catalogue.'}
        </EmptyState>
      ) : (
        <ProductsManagerView rows={rows} full={full} />
      )}
    </div>
  );
}
