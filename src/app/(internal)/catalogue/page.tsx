import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { X } from 'lucide-react';
import { getBrandView, getCategoryChips, getViewer, listCatalogue } from '@/lib/catalogue';
import { BRAND_VIEW_LABEL, type BrandView } from '@/lib/catalogue-shared';
import { CategoryChipRow } from '@/components/category-chips';
import { ProductCard } from '@/components/product-card';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Catalogue' };

const PAGE = 48;
const MAIN_VIEWS: BrandView[] = ['WESTLA', 'WONDERWOOD', 'BOTH'];

type Search = { brand?: string; q?: string; cat?: string; show?: string };

export default async function CataloguePage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const [viewer, view] = await Promise.all([getViewer(), getBrandView(sp.brand)]);
  if (!viewer) redirect('/login');

  const limit = Math.min(Math.max(Number(sp.show) || PAGE, PAGE), 600);
  const q = sp.q?.trim().slice(0, 60) || undefined;
  const cat = sp.cat?.trim().slice(0, 60) || undefined;
  const [{ cards, hasMore }, categories] = await Promise.all([
    listCatalogue(viewer, { view, q, category: cat, limit }),
    getCategoryChips(view),
  ]);

  const href = (patch: Partial<Search>) => {
    const next = new URLSearchParams();
    const merged = { brand: view as string, q, cat, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) next.set(k, String(v));
    return `/catalogue?${next.toString()}`;
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Brand" className="flex rounded-lg border border-line bg-surface p-1">
            {MAIN_VIEWS.map((v) => (
              <Link
                key={v}
                href={href({ brand: v })}
                aria-current={view === v ? 'true' : undefined}
                className={cn('rounded-md px-3 py-1.5 text-sm font-semibold text-muted', view === v && 'bg-ink text-white')}
              >
                {BRAND_VIEW_LABEL[v]}
              </Link>
            ))}
          </div>
          <Link
            href={href({ brand: view === 'GENERAL' ? 'BOTH' : 'GENERAL' })}
            aria-current={view === 'GENERAL' ? 'true' : undefined}
            className={cn('rounded-full border border-line bg-surface px-3 py-1.5 text-sm', view === 'GENERAL' && 'border-general bg-general text-white')}
          >
            General only
          </Link>
        </div>
        <p className="text-xs text-muted">
          {view === 'GENERAL'
            ? 'Showing agency brands only.'
            : `Showing ${view === 'BOTH' ? 'Westla and Wonderwood' : BRAND_VIEW_LABEL[view]} with General agency brands.`}
        </p>
      </div>

      {categories.length ? <CategoryChipRow categories={categories} active={cat} /> : null}

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">
          {cards.length}
          {hasMore ? '+' : ''} {cards.length === 1 ? 'product' : 'products'}
        </span>
        {q ? (
          <Link href={href({ q: undefined })} className="inline-flex items-center gap-1 rounded-full bg-paper px-2.5 py-1 hover:bg-line">
            “{q}” <X className="size-3.5" aria-label="Clear search" />
          </Link>
        ) : null}
        {cat ? (
          <Link href={href({ cat: undefined })} className="inline-flex items-center gap-1 rounded-full bg-paper px-2.5 py-1 hover:bg-line">
            {cat} <X className="size-3.5" aria-label="Clear category" />
          </Link>
        ) : null}
      </div>

      {cards.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line bg-surface p-8 text-center">
          <p className="font-medium">{q || cat ? 'Nothing matches this search in the selected brands.' : 'No products in this brand yet.'}</p>
          <p className="mt-1 text-sm text-muted">
            {q || cat ? (
              <>
                Try another word, or{' '}
                <Link className="underline" href={href({ brand: 'BOTH', q: undefined, cat: undefined })}>
                  show everything
                </Link>
                .
              </>
            ) : (
              'Products appear here as soon as the office adds them.'
            )}
          </p>
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {cards.map((c, i) => (
            <li key={c.id} className="flex">
              <ProductCard card={c} eager={i < 4} />
            </li>
          ))}
        </ul>
      )}

      {hasMore ? (
        <Link href={href({ show: String(limit + PAGE) })} scroll={false} className={cn(buttonVariants({ variant: 'outline' }), 'self-center')}>
          Show more products
        </Link>
      ) : null}
    </div>
  );
}
