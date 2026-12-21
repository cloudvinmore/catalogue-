import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { redirect } from 'next/navigation';
import { BookOpen, PackageOpen, ScanLine, SearchX, X } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { getCatalogueLetters, getCatalogueListing, getCategoryChips, getHeroBannerUrl, getViewer, listCatalogue, lockedBrandView, type Viewer } from '@/lib/catalogue';
import { canAccess } from '@/lib/auth/permissions';
import { canOpen } from '@/lib/nav';
import { BRAND_SWITCH_ITEMS, BRAND_VIEW_LABEL, CATALOGUE_ALPHA, brandsForView, themeForView, type BrandView, type CatalogueLetter } from '@/lib/catalogue-shared';
import { RecentlyViewed } from '@/components/recently-viewed';
import { CATALOGUE_MAX_FIRST, CATALOGUE_PAGE, firstBatchSize } from '@/lib/load-more';
import { BrandLockBadge } from '@/components/brand-lock-badge';
import { BrandSwitcher } from '@/components/brand-switcher';
import { BrandThemeSync } from '@/components/brand-theme-sync';
import { CatalogueChooser, type ChooserPreview } from '@/components/catalogue-chooser';
import { CatalogueGrid } from '@/components/catalogue-grid';
import { CatalogueFilterSheet } from '@/components/catalogue-filter-sheet';
import { CategoryChipRow } from '@/components/category-chips';
import { LetterJumpStrip } from '@/components/letter-jump-strip';
import { PillLinks } from '@/components/pill-links';
import { PriceModeToggle } from '@/components/price-mode-toggle';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';

export const metadata: Metadata = { title: 'Catalogue' };
export const dynamic = 'force-dynamic';

type Search = { brand?: string; q?: string; cat?: string; show?: string; sort?: string; letter?: string };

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

/** The collection's own caption (VESLA and Wonderwud). Nothing for the other pools: a brand shows only its own products. */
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
    </div>
  );
}

export default async function CataloguePage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const viewer = await getViewer();
  if (!viewer) redirect('/login');
  if (!canAccess(viewer.profile, 'view_catalogue')) redirect('/?denied=1');

  // An open customer visit or Present mode locks the catalogue (the listing already holds that pool). No chooser, no brand rail,
  // and a ?brand= in the address is dropped (a redirect), so the URL never claims another brand than the one on screen.
  if (lockedBrandView(viewer) && sp.brand) {
    const keep = new URLSearchParams();
    for (const [k, v] of Object.entries({ q: sp.q, cat: sp.cat, show: sp.show, sort: sp.sort, letter: sp.letter })) if (v) keep.set(k, v);
    const rest = keep.toString();
    redirect(rest ? `/catalogue?${rest}` : '/catalogue');
  }
  // Which pool this address lists, and under what name "Show more" appends to it (the same rule the server action uses).
  const { view, listView, locked, choosing, q, category: cat, sort, letter, scope } = await getCatalogueListing(viewer, { brand: sp.brand, q: sp.q, category: sp.cat, sort: sp.sort, letter: sp.letter });
  const presenting = viewer.present !== null;
  const split = !locked;
  const [{ cards, hasMore, total }, categories, previews, availableLetters] = await Promise.all([
    // `?show=` is what an earlier "Show more" reached: a reload (or a Back the router could not serve itself) draws that far.
    listCatalogue(viewer, { view: listView, q, category: cat, limit: firstBatchSize(sp.show, CATALOGUE_PAGE, CATALOGUE_MAX_FIRST), sort, letter, withTotal: true }),
    getCategoryChips(listView),
    choosing ? chooserPreviews(viewer) : null,
    sort === 'name' ? getCatalogueLetters(viewer, { view: listView, q, category: cat }) : ([] as CatalogueLetter[]),
  ]);
  const showPriceToggle = Boolean(!presenting && viewer.priced && viewer.priceMode && canAccess(viewer.profile, 'view_dp'));
  const showVisitHint = Boolean(!presenting && !viewer.customer && canOpen(viewer.profile, '/customers/new'));
  const heading = locked ? (listView === 'BOTH' ? 'All products' : BRAND_VIEW_LABEL[listView]) : choosing ? 'Catalogue' : BRAND_VIEW_LABEL[listView];
  const customerName = viewer.customer ? viewer.customer.business_name || viewer.customer.full_name : null;

  const href = (patch: Partial<Search>) => {
    const next = new URLSearchParams();
    const merged = { brand: locked ? undefined : (listView as string), q, cat, sort: sort === 'name' ? sort : undefined, letter, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) next.set(k, String(v));
    return `/catalogue?${next.toString()}`;
  };
  const letterSet = new Set(availableLetters);
  const stripLetters: CatalogueLetter[] = letterSet.has('#') || letter === '#' ? [...CATALOGUE_ALPHA, '#'] : [...CATALOGUE_ALPHA];
  const showLetterStrip = sort === 'name' && (availableLetters.length > 0 || Boolean(letter));

  return (
    <div className="flex flex-col gap-6">
      <BrandThemeSync theme={themeForView(listView)} override />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          {/* One brand on screen: its official wordmark is the title (the heading still reads "VESLA" / "Wonderwud" to screen readers). */}
          <h1 translate="no" className={cn('page-title', heading === BRAND_VIEW_LABEL.GENERAL && listView === 'GENERAL' && 'face-general')}>
            {heading === BRAND_VIEW_LABEL[listView] && hasWordmark(listView) ? (
              <BrandWordmark brand={listView} className={listView === 'WESTLA' ? 'py-1.5 [--wm-h:28px] md:py-2 md:[--wm-h:40px]' : 'py-1 [--wm-h:34px] md:[--wm-h:48px]'} />
            ) : (
              heading
            )}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
            <span className="tabular-nums">
              {total} {total === 1 ? 'piece' : 'pieces'}
            </span>
            {showVisitHint ? (
              <Link href="/customers/new" className="hit-44 font-medium underline underline-offset-4 transition-colors hover:text-ink">
                Add customer
              </Link>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {presenting || !canOpen(viewer.profile, '/catalogue/lookbook') ? null : (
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

      {locked ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {customerName && !presenting ? <BrandLockBadge brand={locked} customerName={customerName} /> : null}
          <BrandNote view={listView} />
        </div>
      ) : choosing ? (
        <CatalogueChooser current={view} previews={previews} />
      ) : (
        <div className="hidden flex-col gap-2 md:flex">
          <BrandSwitcher current={listView} items={BRAND_SWITCH_ITEMS.map((v) => ({ view: v.view, label: BRAND_VIEW_LABEL[v.view], href: href({ brand: v.view, letter: undefined, show: undefined }), dot: v.dot }))} />
          <BrandNote view={listView} />
        </div>
      )}

      {/* Phones: Filter button (brand, order) + removable pills for what is active, then the one-tap category chips. */}
      {choosing ? null : (
        <div className="flex flex-wrap items-center gap-2 md:hidden">
          <CatalogueFilterSheet
            brands={locked ? null : BRAND_SWITCH_ITEMS.map((v) => ({ view: v.view, label: BRAND_VIEW_LABEL[v.view] }))}
            brand={listView}
            sort={sort === 'name' ? 'name' : 'newest'}
            q={q}
            cat={cat}
            activeCount={(!locked && listView !== 'BOTH' ? 1 : 0) + (sort === 'name' ? 1 : 0)}
          />
          {!locked && listView !== 'BOTH' ? (
            <Link href={href({ brand: 'BOTH', letter: undefined, show: undefined })} className="hit-44 inline-flex h-11 items-center gap-1.5 rounded-full border border-line-strong bg-surface pr-3 pl-4 text-xs font-medium" translate="no">
              {BRAND_VIEW_LABEL[listView]} <X className="size-3.5" strokeWidth={1.5} aria-label="Clear brand" />
            </Link>
          ) : null}
          {sort === 'name' ? (
            <Link href={href({ sort: 'newest', letter: undefined, show: undefined })} className="hit-44 inline-flex h-11 items-center gap-1.5 rounded-full border border-line-strong bg-surface pr-3 pl-4 text-xs font-medium">
              A–Z <X className="size-3.5" strokeWidth={1.5} aria-label="Clear order" />
            </Link>
          ) : null}
        </div>
      )}

      {categories.length ? <CategoryChipRow categories={categories} active={cat} brand={split && sp.brand ? view : undefined} sort={sort === 'name' ? 'name' : undefined} /> : null}

      <div className={cn('flex flex-col gap-3', !showLetterStrip && 'max-md:hidden')}>
        <div className="hidden md:block">
          <PillLinks
            variant="segmented"
            label="Order of products"
            layoutId="catalogue-sort"
            current={sort}
            items={[
              { key: 'newest', label: 'Recent', href: href({ sort: 'newest', letter: undefined, show: undefined }) },
              { key: 'name', label: 'A–Z', href: href({ sort: 'name', show: undefined }) },
            ]}
          />
        </div>
        {showLetterStrip ? (
          <LetterJumpStrip
            layoutId="catalogue-letter"
            active={letter ?? ''}
            items={[
              { key: '', label: 'All', href: href({ letter: undefined, show: undefined }), disabled: false },
              ...stripLetters.map((l) => ({ key: l, label: l, href: href({ letter: l, show: undefined }), disabled: !letterSet.has(l) })),
            ]}
          />
        ) : null}
      </div>

      {q || cat ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {q ? (
            <Link href={href({ q: undefined, show: undefined })} className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-surface py-1.5 pr-2.5 pl-3.5 text-xs font-medium transition-colors hover:border-ink">
              “{q}” <X className="size-3.5" aria-label="Clear search" />
            </Link>
          ) : null}
          {cat ? (
            <Link href={href({ cat: undefined, show: undefined })} className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-surface py-1.5 pr-2.5 pl-3.5 text-xs font-medium transition-colors hover:border-ink">
              {cat} <X className="size-3.5" aria-label="Clear category" />
            </Link>
          ) : null}
        </div>
      ) : null}

      {/* Not on a screen facing a customer, and not in the way of a search, category or letter jump. */}
      {presenting || q || cat || letter ? null : (
        <RecentlyViewed userId={viewer.profile.id} scope="staff" brands={brandsForView(listView)} photos={Object.fromEntries(cards.flatMap((c) => (c.heroUrl ? [[c.id, c.heroUrl]] : [])))} />
      )}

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
        ) : letter ? (
          <EmptyState
            icon={<SearchX />}
            title={`No products starting with “${letter}”.`}
            actions={
              <Link href={href({ letter: undefined, show: undefined })} className={buttonVariants()}>
                Show all letters
              </Link>
            }
          >
            Choose another letter from the strip above, or switch back to all letters.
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
        <CatalogueGrid
          key={scope}
          scope={scope}
          cards={cards}
          total={total}
          hasMore={hasMore}
          params={{ brandParam: sp.brand?.slice(0, 40), q, category: cat, sort: sp.sort ? sort : undefined, letter }}
          showBrand={listView === 'BOTH'}
        />
      )}
    </div>
  );
}
