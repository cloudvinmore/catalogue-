import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { X } from 'lucide-react';
import { getBrandView, getCategoryChips, getViewer, listCatalogue } from '@/lib/catalogue';
import { canAccess } from '@/lib/auth/permissions';
import type { BrandView } from '@/lib/catalogue-shared';
import { CategoryChipRow } from '@/components/category-chips';
import { ProductCard } from '@/components/product-card';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Catalogue' };

const PAGE = 48;

/** Westla and Wonderwood views always include General (agency) products; General only is its own view. */
const VIEWS: { view: BrandView; label: string; dot?: string }[] = [
  { view: 'BOTH', label: 'All brands' },
  { view: 'WESTLA', label: 'Westla', dot: 'bg-westla' },
  { view: 'WONDERWOOD', label: 'Wonderwood', dot: 'bg-wonderwood' },
  { view: 'GENERAL', label: 'General only', dot: 'bg-general' },
];

type Search = { brand?: string; q?: string; cat?: string; show?: string };

export default async function CataloguePage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const [viewer, view] = await Promise.all([getViewer(), getBrandView(sp.brand)]);
  if (!viewer) redirect('/login');
  if (!canAccess(viewer.profile, 'view_catalogue')) redirect('/?denied=1');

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
    <div className="flex flex-col gap-5">
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="text-[26px] leading-tight font-semibold md:text-3xl">Catalogue</h1>
        <p className="text-sm text-muted">
          {cards.length}
          {hasMore ? '+' : ''} {cards.length === 1 ? 'product' : 'products'}
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <div role="group" aria-label="Brand" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:px-0">
          <div className="flex w-max gap-1 rounded-full bg-ink/6 p-1">
            {VIEWS.map((v) => (
              <Link
                key={v.view}
                href={href({ brand: v.view })}
                aria-current={view === v.view ? 'true' : undefined}
                className={cn('flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold whitespace-nowrap text-muted transition-colors', view === v.view && 'bg-white text-ink shadow-[0_0_0_1px_var(--line)]')}
              >
                {v.dot ? <span className={cn('size-2 rounded-full', v.dot)} aria-hidden /> : null}
                {v.label}
              </Link>
            ))}
          </div>
        </div>
        {view === 'WESTLA' || view === 'WONDERWOOD' ? <p className="text-sm text-muted">Includes General products.</p> : null}
      </div>

      {categories.length ? <CategoryChipRow categories={categories} active={cat} /> : null}

      {q || cat ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {q ? (
            <Link href={href({ q: undefined })} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface py-1.5 pr-2.5 pl-3.5 hover:border-line-strong">
              “{q}” <X className="size-3.5" aria-label="Clear search" />
            </Link>
          ) : null}
          {cat ? (
            <Link href={href({ cat: undefined })} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface py-1.5 pr-2.5 pl-3.5 hover:border-line-strong">
              {cat} <X className="size-3.5" aria-label="Clear category" />
            </Link>
          ) : null}
        </div>
      ) : null}

      {cards.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-surface p-10 text-center">
          <p className="font-semibold">{q || cat ? 'Nothing matches this search.' : 'No products here yet.'}</p>
          <p className="mt-1 text-sm text-muted">
            {q || cat ? (
              <>
                Try another word, or{' '}
                <Link className="underline underline-offset-4" href={href({ brand: 'BOTH', q: undefined, cat: undefined })}>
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
        <ul className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 md:gap-x-5 lg:grid-cols-4">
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
