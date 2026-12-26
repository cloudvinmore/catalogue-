import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { FileUp, ImageIcon, PackageOpen, Palette, Plus, QrCode, Tag } from 'lucide-react';
import { PageBackLink } from '@/components/page-back-link';
import { ActionMenu } from '@/components/ui/action-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { requirePermission } from '@/lib/auth/session';
import { MEDIA_ACCESS, canAccess, canManagePromotions } from '@/lib/auth/permissions';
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
  const canManagePromo = canManagePromotions(profile);
  const rows = await loadProductRows(full);
  // The same three numbers the Admin page counts from, with the overall total when hidden or waiting rows exist.
  const live = rows.filter((r) => r.publish_status === 'PUBLISHED' && r.is_active).length;
  const hidden = rows.filter((r) => r.publish_status === 'PUBLISHED' && !r.is_active).length;
  const rejected = rows.filter((r) => r.publish_status === 'REJECTED').length;
  const waiting = rows.length - live - hidden - rejected;
  const breakdown = [`${live} live`, hidden && `${hidden} hidden`, waiting && `${waiting} waiting`, rejected && `${rejected} rejected`].filter(Boolean).join(', ');
  // The total is already on the All pill below, so the line says only how it splits.
  const summary = breakdown;
  const owner = profile.role === 'super_admin';
  // Secondary tools: Promotions & stock (for Owner & manage_products managers), bulk sheet, shades, banners, QR stickers.
  const secondary = [
    ...(canManagePromo ? [{ key: 'promotions', href: '/admin/promotions', label: 'Promotions & stock', icon: <Tag aria-hidden /> }] : []),
    { key: 'bulk', href: '/admin/products/import', label: full ? 'Update many in Excel' : 'Suggest many in Excel', icon: <FileUp aria-hidden /> },
    ...(full ? [{ key: 'shades', href: '/admin/products/shades', label: 'Made-to-order colours', icon: <Palette aria-hidden /> }] : []),
    ...(navPlacement(profile, '/admin/products/banners') !== 'bar' ? [{ key: 'banners', href: '/admin/products/banners', label: 'Home banners', icon: <ImageIcon aria-hidden /> }] : []),
    ...(navPlacement(profile, '/admin/qr-studio') !== 'bar' ? [{ key: 'qr', href: '/admin/qr-studio', label: 'QR stickers', icon: <QrCode aria-hidden /> }] : []),
  ];

  return (
    <div className="flex flex-col gap-3 sm:gap-4">
      {/* One row on a phone: title and count, the one primary action, and ⋯ for the rest. From 1280px the rest is shown inline. */}
      <div>
        {owner ? <PageBackLink href="/admin" label="Admin" /> : null}
        <header className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="page-title">Products</h1>
            <p className="mt-1 text-[13px] text-muted tabular-nums">{summary}</p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {secondary.map((a) => (
              <Link key={a.key} href={a.href} className={cn(buttonVariants({ variant: 'outline' }), 'hidden xl:inline-flex')}>
                {a.icon}
                {a.label}
              </Link>
            ))}
            <Link href="/admin/products/new" className={cn(buttonVariants(), 'px-3.5 sm:px-5')}>
              <Plus aria-hidden className="size-4" />
              <span className="sm:hidden">Add</span>
              <span className="max-sm:hidden">{full ? 'Add product' : 'Add product'}</span>
            </Link>
            <ActionMenu items={secondary} label="More product tools" className="xl:hidden" />
          </div>
        </header>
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
                  <Plus aria-hidden /> Add a product
                </Link>
                <Link href="/admin/products/import" className={buttonVariants({ variant: 'outline' })}>
                  <FileUp aria-hidden /> Add many in Excel
                </Link>
              </>
            )
          }
        >
          {full ? 'Add one at a time, or upload the Excel template to add many at once.' : 'Add the photos and details. A manager approves it before it goes live.'}
        </EmptyState>
      ) : (
        <ProductsManagerView rows={rows} full={full} canManagePromo={canManagePromo} />
      )}
    </div>
  );
}

