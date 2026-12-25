import type { Metadata } from 'next';
import Link from 'next/link';
import { SearchX } from 'lucide-react';
import { DealerGrid } from '@/components/dealer/dealer-grid';
import { PriceToggle } from '@/components/dealer/price-toggle';
import { DealerWatermark } from '@/components/dealer/watermark';
import { LetterJumpStrip } from '@/components/letter-jump-strip';
import { BrandSwitcher } from '@/components/brand-switcher';
import { CatalogueSearch } from '@/components/catalogue-search';
import { CatalogueToolbar } from '@/components/catalogue-toolbar';
import { CategoryChipRow } from '@/components/category-chips';
import { PromoStockRefresher } from '@/components/promo-stock-refresher';
import { RecentlyViewed } from '@/components/recently-viewed';
import { getSessionProfile } from '@/lib/auth/session';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { dealerCategories, dealerColours, dealerLetters, dealerListing, dealerSortAccess, listDealerCatalogue } from '@/lib/dealer/catalogue';
import { dealerVisibleIds } from './actions';
import { DEALER_BRANDS } from '@/lib/dealer/shared';
import { getDealerViewer } from '@/lib/dealer/viewer';
import { DEALER_MAX_FIRST, DEALER_PAGE, firstBatchSize } from '@/lib/load-more';
import { CATALOGUE_ALPHA, brandSlug, sortChoices, type CatalogueLetter } from '@/lib/catalogue-shared';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';

export const metadata: Metadata = { title: 'Catalogue' };

type Params = { brand?: string; q?: string; cat?: string; sort?: string; letter?: string; n?: string; colour?: string; stock?: string };

export default async function DealerCataloguePage({ searchParams }: { searchParams: Promise<Params> }) {
  const [params, viewer] = await Promise.all([searchParams, getDealerViewer()]);
  if (!viewer) return null;
  const brands = DEALER_BRANDS.filter((b) => viewer.visibleBrands.includes(b.value));
  const { brand, promo, q, category: cat, sort, letter, colour, inStock, scope } = dealerListing(viewer, {
    brand: params.brand,
    q: params.q,
    category: params.cat,
    sort: params.sort,
    letter: params.letter,
    colour: params.colour,
    stock: params.stock,
  });
  const showPromoTab = (viewer.promoOpen && viewer.promoCount > 0) || promo;
  // `?n=` is what an earlier "Show more" reached: a reload draws that far.
  const limit = firstBatchSize(params.n, DEALER_PAGE, DEALER_MAX_FIRST);

  const [{ cards, hasMore, total }, categories, profile, availableLetters, colours] = await Promise.all([
    listDealerCatalogue(viewer, { brand, promo, q, category: cat || undefined, sort, letter, colour, inStock, limit, withTotal: true }),
    dealerCategories(brand, promo),
    getSessionProfile(),
    sort === 'name' ? dealerLetters({ brand, promo, q, category: cat || undefined, colour, inStock }) : ([] as CatalogueLetter[]),
    // Colour names and swatches from the dealer views (no price column), for the Colour filter.
    dealerColours(viewer, { brand, promo, category: cat || undefined }),
  ]);

  // The address as it stands (New arrivals is the default order, so it is left out), for every link that changes one filter.
  const current = { brand: promo ? 'promotions' : brand ? brandSlug(brand) : '', q, cat, sort: sort === 'newest' ? '' : sort, letter: letter ?? '', colour: colour ?? '', stock: inStock ? 'in' : '' };
  const href = (next: Params) => {
    const merged = { ...current, ...next };
    const query = new URLSearchParams(Object.entries(merged).filter((e): e is [string, string] => !!e[1])).toString();
    return query ? `/dealer/catalogue?${query}` : '/dealer/catalogue';
  };
  const showBrandTabs = brands.length > 1 || showPromoTab;
  const switcherItems = [
    ...(brands.length > 1
      ? [
          { view: 'ALL', label: 'All', href: href({ brand: '', cat: '', colour: '', letter: '', n: '' }) },
          ...brands.map((b) => ({ view: b.value, label: b.label, href: href({ brand: brandSlug(b.value), cat: '', colour: '', letter: '', n: '' }) })),
        ]
      : [{ view: 'ALL', label: brands[0]?.label ?? 'Catalogue', href: href({ brand: '', cat: '', colour: '', letter: '', n: '' }) }]),
    ...(showPromoTab ? [{ view: 'PROMO', label: viewer.promoTitle, href: href({ brand: 'promotions', cat: '', colour: '', letter: '', n: '' }) }] : []),
  ];
  const toolbarBrands = showBrandTabs
    ? [
        ...(brands.length > 1
          ? [{ value: '', view: 'ALL', label: 'All brands' }, ...brands.map((b) => ({ value: brandSlug(b.value), view: b.value, label: b.label }))]
          : [{ value: '', view: 'ALL', label: brands[0]?.label ?? 'Catalogue' }]),
        ...(showPromoTab ? [{ value: 'promotions', view: 'PROMO', label: viewer.promoTitle }] : []),
      ]
    : null;
  const letterSet = new Set(availableLetters);
  const stripLetters: CatalogueLetter[] = letterSet.has('#') || letter === '#' ? [...CATALOGUE_ALPHA, '#'] : [...CATALOGUE_ALPHA];
  const showLetterStrip = sort === 'name' && (availableLetters.length > 0 || Boolean(letter));

  return (
    <div className="flex flex-col gap-5">
      <DealerWatermark viewer={viewer} />
      {promo ? <PromoStockRefresher /> : null}
      <header className="flex flex-wrap items-end justify-between gap-3">
        {/* A brand picked: its official wordmark is the title; screen readers hear "VESLA catalogue". */}
        <h1 className="page-title" translate="no">
          {promo ? (
            viewer.promoTitle
          ) : brand && hasWordmark(brand) ? (
            <>
              <BrandWordmark brand={brand} decorative className={brand === 'WESTLA' ? 'py-1.5 [--wm-h:28px] md:py-2 md:[--wm-h:40px]' : 'py-1 [--wm-h:34px] md:[--wm-h:48px]'} />
              <span className="sr-only">{DEALER_BRANDS.find((b) => b.value === brand)?.label} catalogue</span>
            </>
          ) : brand === 'GENERAL' ? (
            <>
              <span className="face-general font-bold">General</span>
              <span className="sr-only"> catalogue</span>
            </>
          ) : (
            'Catalogue'
          )}
        </h1>
        {viewer.hasPrices ? <PriceToggle hidden={viewer.hidden} /> : null}
      </header>
      <p className="-mt-3 text-xs text-muted tabular-nums">
        {total} {total === 1 ? 'product' : 'products'}
      </p>

      <CatalogueSearch
        basePath="/dealer/catalogue"
        q={q || undefined}
        keep={{ brand: current.brand, cat: current.cat, sort: current.sort, colour: current.colour, stock: current.stock }}
        placeholder="Name, code or colour…"
        label="Search products"
      />

      {showBrandTabs ? (
        <div className="hidden md:block">
          <BrandSwitcher current={promo ? 'PROMO' : (brand ?? 'ALL')} items={switcherItems} />
        </div>
      ) : null}

      <div className="flex flex-col gap-3">
        {categories.length ? (
          <CategoryChipRow
            layoutId="dealer-category-pill"
            active={cat || undefined}
            items={[{ key: '', label: 'All', href: href({ cat: '', letter: '', n: '' }) }, ...categories.map((c) => ({ key: c, label: c, href: href({ cat: c, letter: '', n: '' }) }))]}
          />
        ) : null}
        <CatalogueToolbar
          basePath="/dealer/catalogue"
          query={current}
          resetKey="n"
          sort={sort}
          sorts={sortChoices(dealerSortAccess(viewer))}
          colours={colours}
          colour={colour}
          inStock={inStock}
          brands={toolbarBrands}
          brandValue={current.brand}
        />
        {showLetterStrip ? (
          <LetterJumpStrip
            layoutId="dealer-catalogue-letter"
            active={letter ?? ''}
            items={[
              { key: '', label: 'All', href: href({ letter: '', n: '' }), disabled: false },
              ...stripLetters.map((l) => ({ key: l, label: l, href: href({ letter: l, n: '' }), disabled: !letterSet.has(l) })),
            ]}
          />
        ) : null}
      </div>

      {profile && !q && !cat && !letter && !colour && !inStock ? (
        <RecentlyViewed
          userId={profile.id}
          scope="dealer"
          brands={brands.map((b) => b.value).filter((b) => !brand || b === brand)}
          photos={Object.fromEntries(cards.flatMap((c) => (c.heroUrl ? [[c.id, c.heroUrl]] : [])))}
          refs={Object.fromEntries(cards.map((c) => [c.id, c.ref]))}
          verify={dealerVisibleIds}
        />
      ) : null}

      {cards.length ? (
        <DealerGrid
          key={scope}
          scope={scope}
          cards={cards}
          total={total}
          hasMore={hasMore}
          params={{ brand: promo ? 'promotions' : (brand ?? undefined), q: q || undefined, category: cat || undefined, sort: sort === 'newest' ? undefined : sort, letter, colour, stock: inStock ? 'in' : undefined }}
          showBrand={(!brand || promo) && brands.length > 1}
        />
      ) : (
        <EmptyState
          icon={<SearchX />}
          title={q ? `No products match “${q}”` : colour || inStock ? `No ${colour ? `${colour} ` : ''}products${inStock ? ' available to order' : ''}` : letter ? `No products starting with “${letter}”` : 'No products available'}
          actions={
            letter && !q ? (
              <Link href={href({ letter: '', n: '' })} className={buttonVariants({ variant: 'outline' })}>
                Show all letters
              </Link>
            ) : q || cat || brand || colour || inStock ? (
              <Link href="/dealer/catalogue" className={buttonVariants({ variant: 'outline' })}>
                Show all products
              </Link>
            ) : null
          }
        >
          {q || cat || letter || colour || inStock ? 'Try another filter, or clear the selection.' : 'Please contact your INDFURN salesperson for availability.'}
        </EmptyState>
      )}
    </div>
  );
}
