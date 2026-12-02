import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { X } from 'lucide-react';
import { brandSplitAllowed, getBrandView, getCategoryChips, getViewer, listCatalogue } from '@/lib/catalogue';
import { canAccess } from '@/lib/auth/permissions';
import { canOpen } from '@/lib/nav';
import { BRAND_VIEW_LABEL, themeForView, type BrandView } from '@/lib/catalogue-shared';
import { BrandSwitcher } from '@/components/brand-switcher';
import { BrandThemeSync } from '@/components/brand-theme-sync';
import { CatalogueChooser } from '@/components/catalogue-chooser';
import { CategoryChipRow } from '@/components/category-chips';
import { PriceModeToggle } from '@/components/price-mode-toggle';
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
  const split = brandSplitAllowed(viewer);
  const choosing = split && !viewer.customer && !sp.brand && !q && !cat;
  const showPriceToggle = Boolean(!viewer.presenting && viewer.priced && viewer.priceMode && canAccess(viewer.profile, 'view_dp'));
  const showVisitHint = Boolean(!viewer.presenting && !viewer.customer && canOpen(viewer.profile, '/customers/new'));
  const heading = !split ? 'All products' : choosing || view === 'BOTH' ? 'collection' : BRAND_VIEW_LABEL[view];

  const href = (patch: Partial<Search>) => {
    const next = new URLSearchParams();
    const merged = { brand: view as string, q, cat, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) next.set(k, String(v));
    return `/catalogue?${next.toString()}`;
  };

  return (
    <div className="flex flex-col gap-6">
      <BrandThemeSync theme={themeForView(view)} override />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 translate="no" className={cn('page-title', view === 'WESTLA' && 'tracking-[0.04em] uppercase')}>
            {heading}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
            <span className="tabular-nums">
              {cards.length}
              {hasMore ? '+' : ''} {cards.length === 1 ? 'piece' : 'pieces'}
            </span>
            {showVisitHint ? (
              <Link href="/customers/new" className="font-medium underline underline-offset-4 transition-colors hover:text-ink">
                Start a customer visit
              </Link>
            ) : null}
          </div>
        </div>
        {showPriceToggle && viewer.priceMode ? (
          <PriceModeToggle mode={viewer.priceMode} lockReason={viewer.lockReason} segment={viewer.customer?.segment} />
        ) : null}
      </div>

      {!split ? null : choosing ? (
        <CatalogueChooser current={view} />
      ) : (
        <div className="flex flex-col gap-2">
          <BrandSwitcher current={view} items={VIEWS.map((v) => ({ view: v.view, label: BRAND_VIEW_LABEL[v.view], href: href({ brand: v.view }), dot: v.dot }))} />
          {view === 'WESTLA' || view === 'WONDERWOOD' ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              {view === 'WESTLA' ? (
                <span translate="no" className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold tracking-[0.12em] text-primary uppercase">
                  <span className="size-1.5 rounded-full bg-primary" aria-hidden /> Vividly Modern
                </span>
              ) : null}
              {view === 'WONDERWOOD' ? (
                <span translate="no" className="inline-flex items-center gap-1.5 rounded-full border border-gold/25 bg-gold-soft px-2.5 py-0.5 text-[11px] font-semibold tracking-[0.12em] text-gold-ink uppercase">
                  <span className="size-1.5 rounded-full bg-gold" aria-hidden /> Natural character
                </span>
              ) : null}
              <span>Includes General products.</span>
            </div>
          ) : null}
        </div>
      )}

      {categories.length ? <CategoryChipRow categories={categories} active={cat} brand={split && sp.brand ? view : undefined} /> : null}

      {q || cat ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {q ? (
            <Link href={href({ q: undefined })} className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-surface py-1.5 pr-2.5 pl-3.5 text-xs font-medium transition-colors hover:border-ink">
              “{q}” <X className="size-3.5" aria-label="Clear search" />
            </Link>
          ) : null}
          {cat ? (
            <Link href={href({ cat: undefined })} className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-surface py-1.5 pr-2.5 pl-3.5 text-xs font-medium transition-colors hover:border-ink">
              {cat} <X className="size-3.5" aria-label="Clear category" />
            </Link>
          ) : null}
        </div>
      ) : null}

      {cards.length === 0 ? (
        <div className="rounded-[28px] bg-tint px-6 py-14 text-center">
          <p className="font-display text-2xl font-bold tracking-[-0.03em]">{q || cat ? 'Nothing matches this search.' : 'No products here yet.'}</p>
          <p className="mt-2 text-sm text-muted">
            {q || cat ? (
              <>
                Try another word, or{' '}
                <Link className="underline underline-offset-4 hover:text-ink" href={href({ brand: 'BOTH', q: undefined, cat: undefined })}>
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
        <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 xl:grid-cols-4">
          {cards.map((c, i) => (
            <li key={c.id} className="stagger-in flex" style={{ '--i': i } as React.CSSProperties}>
              <ProductCard card={c} eager={i < 4} showBrand={view === 'BOTH'} />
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
