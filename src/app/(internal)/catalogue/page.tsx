import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { BookOpen, PackageOpen, ScanLine, SearchX, X } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { brandSplitAllowed, getBrandView, getCategoryChips, getHeroBannerUrl, getViewer, listCatalogue, type Viewer } from '@/lib/catalogue';
import { canAccess } from '@/lib/auth/permissions';
import { canOpen } from '@/lib/nav';
import { BRAND_SWITCH_ITEMS, BRAND_VIEW_LABEL, themeForView, type BrandView, type CatalogueSort } from '@/lib/catalogue-shared';
import { BrandSwitcher } from '@/components/brand-switcher';
import { BrandThemeSync } from '@/components/brand-theme-sync';
import { CatalogueChooser, type ChooserPreview } from '@/components/catalogue-chooser';
import { CategoryChipRow } from '@/components/category-chips';
import { PillLinks } from '@/components/pill-links';
import { PriceModeToggle } from '@/components/price-mode-toggle';
import { ProductCard } from '@/components/product-card';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Catalogue' };
export const dynamic = 'force-dynamic';

const PAGE = 36;

type Search = { brand?: string; q?: string; cat?: string; show?: string; sort?: string };

const CHOOSER_VIEWS = ['WESTLA', 'WONDERWOOD', 'GENERAL'] as const satisfies readonly BrandView[];

/**
 * Photos and counts for the chooser's three portals: the pool's own Home banner when one is set, else its first product photo;
 * piece counts from the category RPC. Only image URLs and counts leave this function (listCatalogue already runs the price
 * guard; no price is passed on).
 */
async function chooserPreviews(viewer: Viewer): Promise<Record<(typeof CHOOSER_VIEWS)[number], ChooserPreview>> {
  const entries = await Promise.all(
    CHOOSER_VIEWS.map(async (v) => {
      const [banner, list, chips] = await Promise.all([getHeroBannerUrl(v), listCatalogue(viewer, { view: v, limit: 4 }), getCategoryChips(v)]);
      const image = banner ?? list.cards.find((c) => c.heroUrl)?.heroUrl ?? null;
      return [v, { image, count: chips.reduce((n, c) => n + c.products, 0) }] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<(typeof CHOOSER_VIEWS)[number], ChooserPreview>;
}

/** The collection's own caption and, for VESLA and Wonderwud, the note that General products ride along. Nothing for the other pools. */
function BrandNote({ view }: { view: BrandView }) {
  if (view !== 'WESTLA' && view !== 'WONDERWOOD') return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
      {view === 'WESTLA' ? (
        <span translate="no" className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold tracking-[0.12em] text-primary uppercase">
          <span className="size-1.5 rounded-full bg-primary" aria-hidden /> Vividly Modern
        </span>
      ) : (
        <span translate="no" className="inline-flex items-center gap-1.5 rounded-full border border-gold/25 bg-gold-soft px-2.5 py-0.5 text-[11px] font-semibold tracking-[0.12em] text-gold-ink uppercase">
          <span className="size-1.5 rounded-full bg-gold" aria-hidden /> Natural character
        </span>
      )}
      <span>Includes General products.</span>
    </div>
  );
}

export default async function CataloguePage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const [viewer, view] = await Promise.all([getViewer(), getBrandView(sp.brand)]);
  if (!viewer) redirect('/login');
  if (!canAccess(viewer.profile, 'view_catalogue')) redirect('/?denied=1');

  const limit = Math.min(Math.max(Number(sp.show) || PAGE, PAGE), 600);
  const q = sp.q?.trim().slice(0, 60) || undefined;
  const cat = sp.cat?.trim().slice(0, 60) || undefined;
  const sort: CatalogueSort = sp.sort === 'name' ? 'name' : 'newest';
  // A presented screen is locked to its pool (getBrandView already returned it): no chooser, no brand rail, ?brand= ignored.
  const presenting = viewer.present !== null;
  // Quick-reference mode: nobody is being presented to and no catalogue was picked or searched yet, so ask which one to browse.
  const split = !presenting && brandSplitAllowed(viewer);
  const choosing = split && !viewer.customer && !sp.brand && !sp.sort && !q && !cat;
  // A search, the list under the chooser or "View all" must not hide new stock behind a remembered brand: all brands
  // unless one is in the address. Never while presenting: the locked pool is the whole catalogue there.
  const listView: BrandView = !presenting && !sp.brand && (q || choosing || (sp.sort && !viewer.customer)) ? 'BOTH' : view;
  const [{ cards, hasMore }, categories, previews] = await Promise.all([
    listCatalogue(viewer, { view: listView, q, category: cat, limit, sort }),
    getCategoryChips(listView),
    choosing ? chooserPreviews(viewer) : null,
  ]);
  const showPriceToggle = Boolean(!presenting && viewer.priced && viewer.priceMode && canAccess(viewer.profile, 'view_dp'));
  const showVisitHint = Boolean(!presenting && !viewer.customer && canOpen(viewer.profile, '/customers/new'));
  const heading = presenting ? BRAND_VIEW_LABEL[listView] : !split ? 'All products' : choosing ? 'Catalogue' : BRAND_VIEW_LABEL[listView];

  const href = (patch: Partial<Search>) => {
    const next = new URLSearchParams();
    const merged = { brand: presenting ? undefined : (listView as string), q, cat, sort: sort === 'name' ? sort : undefined, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) next.set(k, String(v));
    return `/catalogue?${next.toString()}`;
  };

  return (
    <div className="flex flex-col gap-6">
      <BrandThemeSync theme={themeForView(listView)} override />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 translate="no" className={cn('page-title', listView === 'WESTLA' && 'tracking-[0.04em] uppercase')}>
            {heading}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
            <span className="tabular-nums">
              {cards.length}
              {hasMore ? '+' : ''} {cards.length === 1 ? 'piece' : 'pieces'}
            </span>
            {showVisitHint ? (
              <Link href="/customers/new" className="hit-44 font-medium underline underline-offset-4 transition-colors hover:text-ink">
                Add customer
              </Link>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {presenting ? null : (
            <Link
              href={viewer.customer ? `/catalogue/lookbook?customerId=${viewer.customer.customerId}` : '/catalogue/lookbook'}
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              <BookOpen className="size-4" aria-hidden /> Lookbook PDF
            </Link>
          )}
          {showPriceToggle && viewer.priceMode ? (
            <PriceModeToggle mode={viewer.priceMode} lockReason={viewer.lockReason} segment={viewer.customer?.segment} />
          ) : null}
        </div>
      </div>

      {presenting ? (
        <BrandNote view={listView} />
      ) : !split ? null : choosing ? (
        <CatalogueChooser current={view} previews={previews} />
      ) : (
        <div className="flex flex-col gap-2">
          <BrandSwitcher current={listView} items={BRAND_SWITCH_ITEMS.map((v) => ({ view: v.view, label: BRAND_VIEW_LABEL[v.view], href: href({ brand: v.view }), dot: v.dot }))} />
          <BrandNote view={listView} />
        </div>
      )}

      {categories.length ? <CategoryChipRow categories={categories} active={cat} brand={split && sp.brand ? view : undefined} /> : null}

      <PillLinks
        variant="segmented"
        label="Order of products"
        layoutId="catalogue-sort"
        current={sort}
        items={[
          { key: 'newest', label: 'Recently updated', href: href({ sort: 'newest' }) },
          { key: 'name', label: 'A to Z', href: href({ sort: 'name' }) },
        ]}
      />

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
        q ? (
          <EmptyState
            icon={<SearchX />}
            title={`No products match “${q}”${cat ? ` in ${cat}` : ''}.`}
            actions={
              <>
                <Link href={href({ q: undefined })} className={buttonVariants()}>
                  Clear search
                </Link>
                {!presenting && canOpen(viewer.profile, '/scan') ? (
                  <Link href="/scan" className={buttonVariants({ variant: 'outline' })}>
                    <ScanLine aria-hidden /> Scan QR
                  </Link>
                ) : null}
              </>
            }
          >
            <p>Check the spelling, or try a SKU, colour or category.</p>
            {categories.length ? (
              <div className="mt-4 flex flex-wrap justify-center gap-2" aria-label="Popular categories">
                {categories
                  .filter((c) => c.category !== cat)
                  .slice(0, 6)
                  .map((c) => (
                    <Link key={c.category} href={href({ q: undefined, cat: c.category })} className="press hit-44 inline-flex h-9 items-center rounded-full border border-line bg-surface px-3.5 text-xs font-medium text-ink transition-colors hover:border-primary">
                      {c.category}
                    </Link>
                  ))}
              </div>
            ) : null}
          </EmptyState>
        ) : cat ? (
          <EmptyState
            icon={<SearchX />}
            title={`Nothing in ${cat} for this collection.`}
            actions={
              <Link href={href({ brand: split ? 'BOTH' : undefined, cat: undefined })} className={buttonVariants()}>
                Show everything
              </Link>
            }
          >
            The category has no active products in the brands shown here.
          </EmptyState>
        ) : (
          <EmptyState
            icon={<PackageOpen />}
            title="No products here yet"
            actions={
              !presenting && canOpen(viewer.profile, '/admin/products/new') ? (
                <Link href="/admin/products/new" className={buttonVariants()}>
                  Add a product
                </Link>
              ) : null
            }
          >
            Products appear here as soon as the office adds them.
          </EmptyState>
        )
      ) : (
        <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 sm:gap-y-10 xl:grid-cols-4">
          {cards.map((c, i) => (
            <li key={c.id} className="card-rise flex" style={{ '--i': i } as React.CSSProperties}>
              <ProductCard card={c} eager={i < 4} showBrand={listView === 'BOTH'} />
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
