import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { X } from 'lucide-react';
import { getBrandView, getCategoryChips, getViewer, listCatalogue } from '@/lib/catalogue';
import { canAccess } from '@/lib/auth/permissions';
import { BRAND_VIEW_LABEL, type BrandView } from '@/lib/catalogue-shared';
import { BrandSwitcher } from '@/components/brand-switcher';
import { CatalogueChooser } from '@/components/catalogue-chooser';
import { CategoryChipRow } from '@/components/category-chips';
import { ProductCard } from '@/components/product-card';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Catalogue' };

const PAGE = 48;

/** VESLA and Wonderwud views always include General (agency) products; General only is its own view. */
const VIEWS: { view: BrandView; dot?: string }[] = [
  { view: 'BOTH' },
  { view: 'WESTLA', dot: 'bg-brand-vesla' },
  { view: 'WONDERWOOD', dot: 'bg-brand-wonderwud' },
  { view: 'GENERAL', dot: 'bg-brand-general' },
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

  // Quick-reference mode: nobody is being presented to and no catalogue was picked or searched yet, so ask which one to browse.
  const choosing = !viewer.customer && !sp.brand && !q && !cat;

  const href = (patch: Partial<Search>) => {
    const next = new URLSearchParams();
    const merged = { brand: view as string, q, cat, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) next.set(k, String(v));
    return `/catalogue?${next.toString()}`;
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-end justify-between gap-3">
        <h1 className="page-title">Catalogue</h1>
        <p className="micro pb-1.5 text-muted tabular-nums">
          {cards.length}
          {hasMore ? '+' : ''} {cards.length === 1 ? 'product' : 'products'}
        </p>
      </div>

      {choosing ? (
        <CatalogueChooser current={view} />
      ) : (
        <div className="flex flex-col gap-2">
          <BrandSwitcher current={view} items={VIEWS.map((v) => ({ view: v.view, label: BRAND_VIEW_LABEL[v.view], href: href({ brand: v.view }), dot: v.dot }))} />
          {view === 'WESTLA' || view === 'WONDERWOOD' ? <p className="pl-1 text-[13px] text-muted">Includes General products.</p> : null}
        </div>
      )}

      {categories.length ? <CategoryChipRow categories={categories} active={cat} brand={sp.brand ? view : undefined} /> : null}

      {q || cat ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {q ? (
            <Link href={href({ q: undefined })} className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-surface py-1.5 pr-2.5 pl-3.5 font-medium transition-colors hover:border-ink/40">
              “{q}” <X className="size-3.5" aria-label="Clear search" />
            </Link>
          ) : null}
          {cat ? (
            <Link href={href({ cat: undefined })} className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-surface py-1.5 pr-2.5 pl-3.5 font-medium transition-colors hover:border-ink/40">
              {cat} <X className="size-3.5" aria-label="Clear category" />
            </Link>
          ) : null}
        </div>
      ) : null}

      {cards.length === 0 ? (
        <div className="rounded-3xl border border-line bg-surface px-6 py-14 text-center">
          <p className="font-display text-[26px] leading-tight font-medium">{q || cat ? 'Nothing matches this search.' : 'No products here yet.'}</p>
          <p className="mt-2 text-sm text-muted">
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
        <ul className="grid grid-cols-2 gap-x-3 gap-y-8 sm:grid-cols-3 md:gap-x-6 md:gap-y-11 lg:grid-cols-4">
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
