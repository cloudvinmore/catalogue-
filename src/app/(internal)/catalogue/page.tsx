import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { redirect } from 'next/navigation';
import { BookOpen, PackageOpen, ScanLine, SearchX } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { getCatalogueColours, getCatalogueLetters, getCatalogueListing, getCategoryChips, getHeroBannerUrl, getViewer, listCatalogue, lockedBrandView, staffSortAccess, type Viewer } from '@/lib/catalogue';
import { canAccess } from '@/lib/auth/permissions';
import { can } from '@/lib/auth/roles';
import { canOpen } from '@/lib/nav';
import { BRAND_SWITCH_ITEMS, BRAND_VIEW_LABEL, CATALOGUE_ALPHA, brandsForView, sortChoices, themeForView, type BrandView, type CatalogueLetter } from '@/lib/catalogue-shared';
import { RecentlyViewed } from '@/components/recently-viewed';
import { CATALOGUE_MAX_FIRST, CATALOGUE_PAGE, firstBatchSize } from '@/lib/load-more';
import { BrandLockBadge } from '@/components/brand-lock-badge';
import { BrandSwitcher } from '@/components/brand-switcher';
import { BrandThemeSync } from '@/components/brand-theme-sync';
import { CatalogueChooser, type ChooserPreview } from '@/components/catalogue-chooser';
import { CatalogueGrid } from '@/components/catalogue-grid';
import { CatalogueToolbar } from '@/components/catalogue-toolbar';
import { CategoryChipRow } from '@/components/category-chips';
import { LetterJumpStrip } from '@/components/letter-jump-strip';
import { PresentButton } from '@/components/present-dialog';
import { PriceModeToggle } from '@/components/price-mode-toggle';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';

export const metadata: Metadata = { title: 'Catalogue' };
export const dynamic = 'force-dynamic';

type Search = { brand?: string; q?: string; cat?: string; show?: string; sort?: string; letter?: string; colour?: string; stock?: string };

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

export default async function CataloguePage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const viewer = await getViewer();
  if (!viewer) redirect('/login');
  if (!canAccess(viewer.profile, 'view_catalogue')) redirect('/?denied=1');

  // An open customer visit or Present mode locks the catalogue (the listing already holds that pool). No chooser, no brand rail,
  // and a ?brand= in the address is dropped (a redirect), so the URL never claims another brand than the one on screen.
  if (lockedBrandView(viewer) && sp.brand) {
    const keep = new URLSearchParams();
    for (const [k, v] of Object.entries({ q: sp.q, cat: sp.cat, show: sp.show, sort: sp.sort, letter: sp.letter, colour: sp.colour, stock: sp.stock })) if (v) keep.set(k, v);
    const rest = keep.toString();
    redirect(rest ? `/catalogue?${rest}` : '/catalogue');
  }
  // Which pool this address lists, and under what name "Show more" appends to it (the same rule the server action uses).
  const { view, listView, locked, choosing, q, category: cat, sort, letter, colour, inStock, scope } = await getCatalogueListing(viewer, {
    brand: sp.brand,
    q: sp.q,
    category: sp.cat,
    sort: sp.sort,
    letter: sp.letter,
    colour: sp.colour,
    stock: sp.stock,
  });
  const presenting = viewer.present !== null;
  const split = !locked;
  const [{ cards, hasMore, total }, categories, previews, availableLetters, colours] = await Promise.all([
    // `?show=` is what an earlier "Show more" reached: a reload (or a Back the router could not serve itself) draws that far.
    listCatalogue(viewer, { view: listView, q, category: cat, limit: firstBatchSize(sp.show, CATALOGUE_PAGE, CATALOGUE_MAX_FIRST), sort, letter, colour, inStock, withTotal: true }),
    getCategoryChips(listView),
    choosing ? chooserPreviews(viewer) : null,
    sort === 'name' ? getCatalogueLetters(viewer, { view: listView, q, category: cat, colour, inStock }) : ([] as CatalogueLetter[]),
    // Colour names and swatches only (price-free views), for the Colour filter of this pool and category.
    getCatalogueColours(viewer, { view: listView, category: cat }),
  ]);
  const showPriceToggle = Boolean(!presenting && viewer.priced && viewer.priceMode && canAccess(viewer.profile, 'view_dp'));
  const showVisitHint = Boolean(!presenting && !viewer.customer && canOpen(viewer.profile, '/customers/new'));
  const heading = locked ? (listView === 'BOTH' ? 'All products' : BRAND_VIEW_LABEL[listView]) : choosing ? 'Catalogue' : BRAND_VIEW_LABEL[listView];
  const customerName = viewer.customer ? viewer.customer.business_name || viewer.customer.full_name : null;

  // The address as it stands (New arrivals is the default order, so it is left out), for every link that changes one filter.
  const current = { brand: locked ? undefined : (listView as string), q, cat, sort: sort === 'newest' ? undefined : sort, letter, colour, stock: inStock ? 'in' : undefined };
  const href = (patch: Partial<Search>) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...current, ...patch })) if (v) next.set(k, String(v));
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
          {/* Never on a screen that is already presenting, nor for Digital Marketing or the Team (no `showroom`). */}
          {!presenting && can(viewer.profile, 'showroom') ? (
            <PresentButton canPresent={canAccess(viewer.profile, 'view_mrp')} pool={view} poolFixed={viewer.customer !== null} />
          ) : null}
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
        customerName && !presenting ? <BrandLockBadge brand={locked} customerName={customerName} /> : null
      ) : choosing ? (
        <CatalogueChooser current={view} previews={previews} />
      ) : (
        <div className="hidden md:block">
          <BrandSwitcher current={listView} items={BRAND_SWITCH_ITEMS.map((v) => ({ view: v.view, label: BRAND_VIEW_LABEL[v.view], href: href({ brand: v.view, letter: undefined, colour: undefined, show: undefined }), dot: v.dot }))} />
        </div>
      )}

      <div className="flex flex-col gap-3">
        {categories.length ? (
          <CategoryChipRow
            active={cat}
            items={[{ key: '', label: 'All', href: href({ cat: undefined, letter: undefined }) }, ...categories.map((c) => ({ key: c.category, label: c.category, href: href({ cat: c.category, letter: undefined }) }))]}
          />
        ) : null}
        {/* The ledger line: brand (phones), order, colour, In stock and the search on screen. */}
        <CatalogueToolbar
          basePath="/catalogue"
          query={current}
          resetKey="show"
          sort={sort}
          sorts={sortChoices(staffSortAccess(viewer))}
          colours={colours}
          colour={colour}
          inStock={inStock}
          brands={locked ? null : BRAND_SWITCH_ITEMS.map((v) => ({ value: v.view, view: v.view, label: BRAND_VIEW_LABEL[v.view] }))}
          brandValue={listView}
          showSearch
        />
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

      {/* Not on a screen facing a customer, and not in the way of a search, category or letter jump. */}
      {presenting || q || cat || letter || colour || inStock ? null : (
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
            <p>Check the spelling, or try a code, colour or category.</p>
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
        ) : colour || inStock ? (
          <EmptyState
            icon={<SearchX />}
            title={colour ? `Nothing in ${colour}${inStock ? ' in stock' : ''} here.` : 'Nothing in stock here.'}
            actions={
              <Link href={href({ colour: undefined, stock: undefined, letter: undefined })} className={buttonVariants()}>
                Clear colour and stock
              </Link>
            }
          >
            Try another colour, or show every product.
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
          params={{ brandParam: sp.brand?.slice(0, 40), q, category: cat, sort: sp.sort ? sort : undefined, letter, colour, stock: inStock ? 'in' : undefined }}
          showBrand={listView === 'BOTH'}
        />
      )}
    </div>
  );
}
