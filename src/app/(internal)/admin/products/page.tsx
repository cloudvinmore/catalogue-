import type { Metadata } from 'next';
import Link from 'next/link';
import { ImageOff, Plus } from 'lucide-react';
import { requirePermission } from '@/lib/auth/session';
import { heroImagePath, listAdminProducts, signImagePaths } from '@/lib/products';
import { formatINR } from '@/lib/money';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { BRANDS } from '@/lib/types';
import { BrandBadge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Products' };

/** Owner and catalogue editors (manage_products, which always comes with dealer price, so DP may show here). */
export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ q?: string; brand?: string }> }) {
  const profile = await requirePermission('manage_products');
  // The owner reaches Bulk import from the admin tabs (phones, tablets) and the sidebar (desktop); a catalogue editor only from here.
  const showImport = profile.role !== 'super_admin';
  const { q, brand } = await searchParams;
  const products = await listAdminProducts({ q, brand });
  const heroes = products.map((p) => heroImagePath(p.product_variants));
  const urls = await signImagePaths(heroes.filter((h): h is string => !!h));

  const filterHref = (b?: string) => {
    const sp = new URLSearchParams();
    if (q) sp.set('q', q);
    if (b) sp.set('brand', b);
    const s = sp.toString();
    return `/admin/products${s ? `?${s}` : ''}`;
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Products</h1>
          <p className="text-sm text-muted">
            {products.length} {products.length === 1 ? 'product' : 'products'}
            {q ? ` matching “${q}”` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/admin/products/banners" className={buttonVariants({ variant: 'outline' })}>
            Home banners
          </Link>
          {showImport ? (
            <Link href="/admin/products/import" className={buttonVariants({ variant: 'outline' })}>
              Bulk import
            </Link>
          ) : null}
          <Link href="/admin/products/new" className={buttonVariants()}>
            <Plus /> Add product
          </Link>
        </div>
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by brand">
        {[undefined, ...BRANDS].map((b) => (
          <Link
            key={b ?? 'all'}
            href={filterHref(b)}
            aria-current={brand === b || (!brand && !b) ? 'true' : undefined}
            className={cn(
              'rounded-full border border-line bg-surface px-3 py-1 text-sm',
              (brand === b || (!brand && !b)) && 'border-primary bg-primary text-on-primary',
            )}
          >
            {b ? formatBrandLabel(b) : 'All brands'}
          </Link>
        ))}
      </div>

      {products.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line bg-surface p-8 text-center">
          <p className="font-medium">{q || brand ? 'No products match this filter.' : 'No products yet.'}</p>
          <p className="mt-1 text-sm text-muted">Add one at a time, or upload the Excel template to add many at once.</p>
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
          {products.map((p, i) => {
            const hero = heroes[i];
            const active = p.product_variants.filter((v) => v.is_active);
            return (
              <li key={p.id}>
                <Link href={`/admin/products/${p.id}`} className="flex items-center gap-3 p-3 hover:bg-paper">
                  <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-paper">
                    {hero && urls[hero] ? (
                      <img src={urls[hero]} alt="" loading="lazy" className="size-full object-cover" />
                    ) : (
                      <ImageOff className="size-5 text-muted" aria-label="No photo" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-semibold">{p.name}</span>
                      <BrandBadge brand={p.brand} subBrand={p.sub_brand} />
                      {!p.is_active ? <span className="text-xs text-danger">Hidden</span> : null}
                    </span>
                    <span className="block text-sm text-muted">
                      {p.sku_code} · {p.categories.join(', ')}
                    </span>
                    <span className="mt-1 flex items-center gap-1">
                      {active.slice(0, 8).map((v) => (
                        <span
                          key={v.id}
                          title={v.color_name}
                          className="size-3.5 rounded-full border border-line"
                          style={{ background: v.color_hex ?? 'var(--tint)' }}
                        />
                      ))}
                      <span className="ml-1 text-xs text-muted">
                        {active.length} {active.length === 1 ? 'colour' : 'colours'}
                      </span>
                    </span>
                  </span>
                  <span className="hidden shrink-0 text-right text-sm sm:block">
                    <span className="block">DP {formatINR(p.dp_price, { whole: true })}</span>
                    <span className="block text-muted">MRP {formatINR(p.mrp_price, { whole: true })}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
