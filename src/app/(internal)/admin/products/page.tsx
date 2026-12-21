import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { FileUp, PackageOpen, Plus } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { requirePermission } from '@/lib/auth/session';
import { MEDIA_ACCESS, canAccess } from '@/lib/auth/permissions';
import { navPlacement } from '@/lib/nav';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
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
  const rows = await loadProductRows(full);
  const showQrInline = navPlacement(profile, '/admin/qr-studio') === null;
  const showBannersInline = navPlacement(profile, '/admin/products/banners') !== 'bar';

  return (
    <div className="flex flex-col gap-3 sm:gap-4">
      {/* Compact single-row header on mobile so 3–4 product rows fit in the first phone viewport. */}
      <header className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="font-display text-[28px] leading-none font-bold tracking-[-0.02em] text-ink sm:text-4xl">Products</h1>
          <span
            aria-label={`${rows.length} total ${rows.length === 1 ? 'product' : 'products'}`}
            className="inline-flex h-6 shrink-0 items-center rounded-full border border-line bg-tint px-2 text-xs font-semibold text-ink-2 tabular-nums"
          >
            {rows.length}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {/* Desktop-only direct links when they are not in the dock. */}
          {showBannersInline ? (
            <Link href="/admin/products/banners" className={cn(buttonVariants({ variant: 'outline' }), 'hidden xl:inline-flex')}>
              Home banners
            </Link>
          ) : null}
          {showQrInline ? (
            <Link href="/admin/qr-studio" className={cn(buttonVariants({ variant: 'outline' }), 'hidden lg:inline-flex')}>
              QR stickers
            </Link>
          ) : null}
          <Link
            href="/admin/products/import"
            aria-label={full ? 'Bulk upload' : 'Bulk submit'}
            className={cn(buttonVariants({ variant: 'outline' }), 'px-3 sm:px-4')}
          >
            <FileUp aria-hidden className="size-4" />
            <span className="sm:hidden">Bulk</span>
            <span className="max-sm:hidden">{full ? 'Bulk upload' : 'Bulk submit'}</span>
          </Link>
          <Link href="/admin/products/new" className={cn(buttonVariants(), 'px-3.5 sm:px-5')}>
            <Plus aria-hidden className="size-4" />
            <span className="sm:hidden">Add</span>
            <span className="max-sm:hidden">{full ? 'Add product' : 'Submit new product'}</span>
          </Link>
        </div>
      </header>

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

