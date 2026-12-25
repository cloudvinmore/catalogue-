import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { redirect } from 'next/navigation';
import { PackageOpen, ScanLine, SearchX } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { getBrandStripArt, getCatalogueColours, getCatalogueLetters, getCatalogueListing, getCategoryChips, getViewer, listCatalogue, lockedBrandView, staffSortAccess, type BrandArt } from '@/lib/catalogue';
import type { Brand } from '@/lib/types';
import { getPromoCatalogueState } from '@/lib/promo';
import { canAccess } from '@/lib/auth/permissions';
import { can } from '@/lib/auth/roles';
import { canOpen } from '@/lib/nav';
import { BRAND_SWITCH_ITEMS, BRAND_SWITCH_PROMO, BRAND_TAGLINE, BRAND_VIEW_LABEL, CATALOGUE_ALPHA, brandsForView, parseBrandView, sortChoices, themeForView, type CatalogueLetter } from '@/lib/catalogue-shared';
import { RecentlyViewed } from '@/components/recently-viewed';
import { CATALOGUE_MAX_FIRST, CATALOGUE_PAGE, firstBatchSize } from '@/lib/load-more';
import { BrandLockBadge } from '@/components/brand-lock-badge';
import { BrandSwitcher } from '@/components/brand-switcher';
import { CatalogueBrandStrip } from '@/components/catalogue-brand-strip';
import { BrandThemeSync } from '@/components/brand-theme-sync';
import { CatalogueGrid } from '@/components/catalogue-grid';
import { CatalogueToolbar } from '@/components/catalogue-toolbar';
import { CategoryChipRow } from '@/components/category-chips';
import { LetterJumpStrip } from '@/components/letter-jump-strip';
import { PresentButton } from '@/components/present-dialog';
import { PriceModeToggle } from '@/components/price-mode-toggle';
import { PromoStockRefresher } from '@/components/promo-stock-refresher';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';

export const metadata: Metadata = { title: 'Catalogue' };
export const dynamic = 'force-dynamic';

type Search = { brand?: string; q?: string; cat?: string; show?: string; sort?: string; letter?: string; colour?: string; stock?: string };

export default async function CataloguePage({ searchParams }: { searchParams: Promise<Search> }) {
  const [sp, viewer, promoState] = await Promise.all([searchParams, getViewer(), getPromoCatalogueState()]);
  if (!viewer) redirect('/login');
  if (!canAccess(viewer.profile, 'view_catalogue')) redirect('/?denied=1');

  const promoLive = promoState.live && promoState.count > 0;
  const promoTitle = promoState.settings.title || BRAND_VIEW_LABEL.PROMO;
  const lockedView = lockedBrandView(viewer);
  const wantsPromo = parseBrandView(sp.brand) === 'PROMO';
  // During an open customer visit (not Present mode), salespeople can access Promotions without ending the visit.
  const visitPromoAllowed = Boolean(lockedView && !viewer.present && wantsPromo && promoLive);

  // An open customer visit or Present mode locks the catalogue (except visiting Promotions during a live customer visit).
  if (lockedView && sp.brand && !visitPromoAllowed) {
    const keep = new URLSearchParams();
    for (const [k, v] of Object.entries({ q: sp.q, cat: sp.cat, show: sp.show, sort: sp.sort, letter: sp.letter, colour: sp.colour, stock: sp.stock })) if (v) keep.set(k, v);
    const rest = keep.toString();
    redirect(rest ? `/catalogue?${rest}` : '/catalogue');
  }
  // Which pool this address lists, and under what name "Show more" appends to it (the same rule the server action uses).
  const { listView, locked, q, category: cat, sort, letter, colour, inStock, scope } = await getCatalogueListing(viewer, {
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
  // The brand pictures: only on the unfiltered All brands page, never while a visit or Present mode locks the catalogue. It is
  // the brand control while it is on screen, so the rail and the phone brand menu step aside.
  const showBrandStrip = !locked && !presenting && !sp.brand && !q && !cat && !letter && !colour && !inStock;
  const [{ cards, hasMore, total }, categories, availableLetters, colours, brandArt] = await Promise.all([
    // `?show=` is what an earlier "Show more" reached: a reload (or a Back the router could not serve itself) draws that far.
    listCatalogue(viewer, { view: listView, q, category: cat, limit: firstBatchSize(sp.show, CATALOGUE_PAGE, CATALOGUE_MAX_FIRST), sort, letter, colour, inStock, withTotal: true }),
    getCategoryChips(listView),
    sort === 'name' ? getCatalogueLetters(viewer, { view: listView, q, category: cat, colour, inStock }) : ([] as CatalogueLetter[]),
    // Colour names and swatches only (price-free views), for the Colour filter of this pool and category.
    getCatalogueColours(viewer, { view: listView, category: cat }),
    showBrandStrip ? getBrandStripArt(viewer) : ({} as Partial<Record<Brand | 'PROMO', BrandArt>>),
  ]);
  const showPriceToggle = Boolean(!presenting && viewer.priced && viewer.priceMode && canAccess(viewer.profile, 'view_dp'));
  // "All brands" is what the brand picker says; the page itself is the catalogue.
  const heading = listView === 'BOTH' ? (locked ? 'All products' : 'Catalogue') : listView === 'PROMO' ? promoTitle : BRAND_VIEW_LABEL[listView];
  const codes = !presenting && !viewer.priced;
  const customerName = viewer.customer ? viewer.customer.business_name || viewer.customer.full_name : null;

  // The address as it stands (New arrivals is the default order, so it is left out), for every link that changes one filter.
  // `brand` is carried only when the address already names one, so clearing a filter brings the brand pictures back.
  const currentBrand = listView === 'PROMO' ? 'promotions' : locked || !sp.brand ? undefined : (listView as string);
  const current = { brand: currentBrand, q, cat, sort: sort === 'newest' ? undefined : sort, letter, colour, stock: inStock ? 'in' : undefined };
  const href = (patch: Partial<Search>) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...current, ...patch })) if (v) next.set(k, String(v));
    const query = next.toString();
    return query ? `/catalogue?${query}` : '/catalogue';
  };
  const brandHref = (brand: string | undefined) => href({ brand, cat: undefined, letter: undefined, colour: undefined, show: undefined });
  const switchItems = promoLive || listView === 'PROMO' ? [...BRAND_SWITCH_ITEMS, BRAND_SWITCH_PROMO] : BRAND_SWITCH_ITEMS;
  const labelForView = (v: (typeof switchItems)[number]['view']) => (v === 'PROMO' ? promoTitle : BRAND_VIEW_LABEL[v]);
  const paramForView = (v: (typeof switchItems)[number]['view']) => (v === 'PROMO' ? 'promotions' : v);
  const letterSet = new Set(availableLetters);
  const stripLetters: CatalogueLetter[] = letterSet.has('#') || letter === '#' ? [...CATALOGUE_ALPHA, '#'] : [...CATALOGUE_ALPHA];
  const showLetterStrip = sort === 'name' && (availableLetters.length > 0 || Boolean(letter));

  return (
    <div className="flex flex-col gap-3 md:gap-6">
      <BrandThemeSync theme={themeForView(listView)} override />
      {listView === 'PROMO' ? <PromoStockRefresher /> : null}
      <div className="-mt-2 flex items-start justify-between gap-3 md:mt-0 md:items-end md:gap-4">
        <div className="min-w-0">
          {/* One brand on screen: its official wordmark is the title (the heading still reads "VESLA" / "Wonderwud" to screen readers). */}
          <h1 translate="no" className={cn('page-title', heading === BRAND_VIEW_LABEL.GENERAL && listView === 'GENERAL' && 'face-general font-bold')}>
            {heading === BRAND_VIEW_LABEL[listView] && hasWordmark(listView) ? (
              <BrandWordmark brand={listView} className={cn('max-w-full min-w-0 shrink', listView === 'WESTLA' ? 'py-1.5 [--wm-h:24px] md:py-2 md:[--wm-h:40px]' : 'py-1 [--wm-h:23px] min-[420px]:[--wm-h:30px] md:[--wm-h:48px]')} />
            ) : (
              heading
            )}
          </h1>
          <p className="mt-1 text-[13px] text-muted tabular-nums md:mt-2">
            {BRAND_TAGLINE[listView] ? `${BRAND_TAGLINE[listView]}, ` : ''}
            {total} {total === 1 ? 'product' : 'products'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {/* Never on a screen that is already presenting, nor for Digital Marketing or the Team (no `showroom`). */}
          {!presenting && can(viewer.profile, 'showroom') ? (
            <PresentButton canPresent={canAccess(viewer.profile, 'view_mrp')} pool={listView} poolFixed={viewer.customer !== null} compact />
          ) : null}
          {showPriceToggle && viewer.priceMode ? (
            <PriceModeToggle mode={viewer.priceMode} lockReason={viewer.lockReason} segment={viewer.customer?.segment} />
          ) : null}
        </div>
      </div>

      {locked ? (
        customerName && !presenting ? (
          <div className="flex flex-wrap items-center gap-2">
            <BrandLockBadge brand={locked} />
            {promoLive ? (
              listView === 'PROMO' ? (
                <Link
                  href={brandHref(undefined)}
                  replace
                  scroll={false}
                  className="press-sm inline-flex h-10 items-center rounded-full border border-line bg-surface px-4 text-[13px] font-medium text-ink hover:border-line-strong"
                >
                  Back to {BRAND_VIEW_LABEL[locked]}
                </Link>
              ) : (
                <Link
                  href={brandHref('promotions')}
                  replace
                  scroll={false}
                  className="press-sm inline-flex h-10 items-center gap-1.5 rounded-full border border-gold/45 bg-gold-soft/60 px-4 text-[13px] font-semibold text-gold-ink hover:bg-gold-soft"
                >
                  <span aria-hidden className="size-1.5 rounded-full bg-brand-promo" />
                  {promoTitle}
                </Link>
              )
            ) : null}
          </div>
        ) : null
      ) : showBrandStrip ? (
        <CatalogueBrandStrip
          art={brandArt}
          hrefs={{ WESTLA: brandHref('WESTLA'), WONDERWOOD: brandHref('WONDERWOOD'), GENERAL: brandHref('GENERAL') }}
          promo={promoLive ? { href: brandHref('promotions'), count: promoState.count, title: promoTitle, art: brandArt.PROMO } : null}
        />
      ) : (
        <div className="hidden md:block">
          <BrandSwitcher
            current={listView}
            items={switchItems.map((v) => ({ view: v.view, label: labelForView(v.view), href: brandHref(paramForView(v.view)), dot: v.dot }))}
          />
        </div>
      )}

      <div className="flex flex-col gap-1.5 md:gap-3">
        {categories.length ? (
          <CategoryChipRow
            active={cat}
            items={[{ key: '', label: 'All', href: href({ cat: undefined, letter: undefined }) }, ...categories.map((c) => ({ key: c.category, label: c.category, href: href({ cat: c.category, letter: undefined }) }))]}
          />
        ) : null}
        {/* The ledger line: brand (phones), order, colour, Available to order and the search on screen. */}
        <CatalogueToolbar
          basePath="/catalogue"
          query={current}
          resetKey="show"
          sort={sort}
          sorts={sortChoices(staffSortAccess(viewer))}
          colours={colours}
          colour={colour}
          inStock={inStock}
          brands={locked || showBrandStrip ? null : switchItems.map((v) => ({ value: paramForView(v.view), view: v.view, label: labelForView(v.view) }))}
          brandValue={paramForView(listView)}
          showSearch
          stockFirst={codes}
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
            title={`No products in ${cat} for this collection.`}
            actions={
              <Link href={href({ brand: split ? 'BOTH' : undefined, cat: undefined })} className={buttonVariants()}>
                Show all products
              </Link>
            }
          >
            The category has no active products in the brands shown here.
          </EmptyState>
        ) : colour || inStock ? (
          <EmptyState
            icon={<SearchX />}
            title={colour ? `No ${colour} products${inStock ? ' available to order' : ''}.` : 'No products available to order.'}
            actions={
              <Link href={href({ colour: undefined, stock: undefined, letter: undefined })} className={buttonVariants()}>
                Clear filters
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
            title="No products available"
            actions={
              !presenting && canOpen(viewer.profile, '/admin/products/new') ? (
                <Link href="/admin/products/new" className={buttonVariants()}>
                  Add a product
                </Link>
              ) : null
            }
          >
            Products will appear here once published.
          </EmptyState>
        )
      ) : (
        <CatalogueGrid
          key={scope}
          scope={scope}
          cards={cards}
          total={total}
          hasMore={hasMore}
          params={{ brandParam: listView === 'PROMO' ? 'promotions' : sp.brand?.slice(0, 40), q, category: cat, sort: sp.sort ? sort : undefined, letter, colour, stock: inStock ? 'in' : undefined }}
          showBrand={listView === 'BOTH' || listView === 'PROMO'}
          showCode={codes}
        />
      )}
    </div>
  );
}
