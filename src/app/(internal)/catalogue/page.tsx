import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { BookOpen, PackageOpen, ScanLine, SearchX, X } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { brandSplitAllowed, getBrandView, getCategoryChips, getHeroBannerUrl, getViewer, listCatalogue, type Viewer } from '@/lib/catalogue';
import { canAccess } from '@/lib/auth/permissions';
import { canOpen } from '@/lib/nav';
import { BRAND_VIEW_LABEL, themeForView, type BrandView, type CatalogueSort } from '@/lib/catalogue-shared';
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

/** VESLA and Wonderwud views always include General (agency) products; General only is its own view. */
const VIEWS: { view: BrandView; dot?: string }[] = [
  { view: 'BOTH' },
  { view: 'WESTLA', dot: 'bg-brand-vesla' },
  { view: 'WONDERWOOD', dot: 'bg-brand-wonderwud' },
  { view: 'GENERAL', dot: 'bg-brand-general' },
];

type Search = { brand?: string; q?: string; cat?: string; show?: string; sort?: string };

const CHOOSER_VIEWS = ['WESTLA', 'WONDERWOOD', 'BOTH', 'GENERAL'] as const satisfies readonly BrandView[];

/**
 * Photos and counts for the chooser: the owner's hero banner for VESLA / Wonderwud when one is set, else the collection's first
 * product photo; three product photos per tile; piece counts from the category RPC. Only image URLs and counts leave this
 * function (listCatalogue already runs the price guard; no price is passed on).
 */
async function chooserPreviews(viewer: Viewer, allBrands: ReturnType<typeof listCatalogue>): Promise<Record<(typeof CHOOSER_VIEWS)[number], ChooserPreview>> {
  const [banners, lists, chips] = await Promise.all([
    Promise.all([getHeroBannerUrl('WESTLA'), getHeroBannerUrl('WONDERWOOD')]),
    // The All brands tile is the first pieces of the list shown below the chooser: not read a second time.
    Promise.all(CHOOSER_VIEWS.map((v) => (v === 'BOTH' ? allBrands : listCatalogue(viewer, { view: v, limit: 4 })))),
    Promise.all(CHOOSER_VIEWS.map((v) => getCategoryChips(v))),
  ]);
  const entries = CHOOSER_VIEWS.map((v, i) => {
    const photos = lists[i].cards.map((c) => c.heroUrl).filter((u): u is string => Boolean(u));
    return [v, { image: (i < 2 ? banners[i] : null) ?? photos[0] ?? null, thumbs: photos.slice(0, 3), count: chips[i].reduce((n, c) => n + c.products, 0) }] as const;
  });
  return Object.fromEntries(entries) as Record<(typeof CHOOSER_VIEWS)[number], ChooserPreview>;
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
  // Quick-reference mode: nobody is being presented to and no catalogue was picked or searched yet, so ask which one to browse.
  const split = brandSplitAllowed(viewer);
  const choosing = split && !viewer.customer && !sp.brand && !sp.sort && !q && !cat;
  // A search, the list under the chooser or "View all" must not hide new stock behind a remembered brand: all brands
  // unless one is in the address.
  const listView: BrandView = !sp.brand && (q || choosing || (sp.sort && !viewer.customer)) ? 'BOTH' : view;
  // While choosing, listView is BOTH with no search or category, newest first: the same rows the All brands tile shows.
  const list = listCatalogue(viewer, { view: listView, q, category: cat, limit, sort });
  const [{ cards, hasMore }, categories, previews] = await Promise.all([list, getCategoryChips(listView), choosing ? chooserPreviews(viewer, list) : null]);
  const showPriceToggle = Boolean(viewer.priced && viewer.priceMode && canAccess(viewer.profile, 'view_dp'));
  const showVisitHint = Boolean(!viewer.customer && canOpen(viewer.profile, '/customers/new'));
  const heading = !split ? 'All products' : choosing ? 'Catalogue' : BRAND_VIEW_LABEL[listView];

  const href = (patch: Partial<Search>) => {
    const next = new URLSearchParams();
    const merged = { brand: listView as string, q, cat, sort: sort === 'name' ? sort : undefined, ...patch };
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
                Start a customer visit
              </Link>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={viewer.customer ? `/catalogue/lookbook?customerId=${viewer.customer.customerId}` : '/catalogue/lookbook'}
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            <BookOpen className="size-4" aria-hidden /> Lookbook PDF
          </Link>
          {showPriceToggle && viewer.priceMode ? (
            <PriceModeToggle mode={viewer.priceMode} lockReason={viewer.lockReason} segment={viewer.customer?.segment} />
          ) : null}
        </div>
      </div>

      {!split ? null : choosing ? (
        <CatalogueChooser current={view} previews={previews} />
      ) : (
        <div className="flex flex-col gap-2">
          <BrandSwitcher current={listView} items={VIEWS.map((v) => ({ view: v.view, label: BRAND_VIEW_LABEL[v.view], href: href({ brand: v.view }), dot: v.dot }))} />
          {listView === 'WESTLA' || listView === 'WONDERWOOD' ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              {listView === 'WESTLA' ? (
                <span translate="no" className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold tracking-[0.12em] text-primary uppercase">
                  <span className="size-1.5 rounded-full bg-primary" aria-hidden /> Vividly Modern
                </span>
              ) : null}
              {listView === 'WONDERWOOD' ? (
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

      <PillLinks
        variant="segmented"
        label="Order of products"
        layoutId="catalogue-sort"
        current={sort}
        items={[
          { key: 'newest', label: 'Recently Updated', href: href({ sort: 'newest' }) },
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
                {canOpen(viewer.profile, '/scan') ? (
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
              canOpen(viewer.profile, '/admin/products/new') ? (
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
