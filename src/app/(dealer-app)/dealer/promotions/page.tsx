import type { Metadata } from 'next';
import Link from 'next/link';
import { SearchX, Tag } from 'lucide-react';
import { CatalogueSearch } from '@/components/catalogue-search';
import { CatalogueToolbar } from '@/components/catalogue-toolbar';
import { CategoryChipRow } from '@/components/category-chips';
import { DealerGrid } from '@/components/dealer/dealer-grid';
import { PriceToggle } from '@/components/dealer/price-toggle';
import { DealerWatermark } from '@/components/dealer/watermark';
import { LetterJumpStrip } from '@/components/letter-jump-strip';
import { PromoStockRefresher } from '@/components/promo-stock-refresher';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { CATALOGUE_ALPHA, sortChoices, type CatalogueLetter } from '@/lib/catalogue-shared';
import { dealerCategories, dealerColours, dealerLetters, dealerPromoListing, dealerSortAccess, listDealerCatalogue } from '@/lib/dealer/catalogue';
import { getDealerViewer } from '@/lib/dealer/viewer';
import { DEALER_MAX_FIRST, DEALER_PAGE, firstBatchSize } from '@/lib/load-more';
import { formatPromoWindow } from '@/lib/promo-shared';

export const metadata: Metadata = { title: 'Promotions' };

type Params = { q?: string; cat?: string; sort?: string; letter?: string; n?: string; colour?: string };

/**
 * Standalone Dealer Promotions catalogue (`/dealer/promotions`).
 * - Auto-hides 0-stock sold-out promo items completely (`listDealerCatalogue` + SQL RPCs enforce `promo_in_stock = true`).
 * - Never exposes raw `promo_stock` counts or `in_draft_qty` (only Owner opt-in `promoStockVisible` when enabled).
 * - Calm empty state when Promotions is disabled, outside `[starts_at, ends_at]`, hidden from dealers, or has 0 in-stock models.
 */
export default async function DealerPromotionsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const [params, viewer] = await Promise.all([searchParams, getDealerViewer()]);
  if (!viewer) return null;

  const promoTitle = viewer.promoTitle || 'Promotions';
  const windowLabel = formatPromoWindow(viewer.promoStartsAt, viewer.promoEndsAt);

  if (!viewer.promoOpen || viewer.promoCount === 0) {
    return (
      <div className="flex flex-col gap-6">
        <DealerWatermark viewer={viewer} />
        <header className="flex flex-wrap items-end justify-between gap-3">
          <h1 className="page-title">{promoTitle}</h1>
          {viewer.hasPrices ? <PriceToggle hidden={viewer.hidden} /> : null}
        </header>
        <EmptyState
          icon={<Tag />}
          title="No active promotions right now"
          actions={
            <Link href="/dealer/catalogue" className={buttonVariants()}>
              Browse catalogue
            </Link>
          }
        >
          Browse the regular catalogue for our full collection.
        </EmptyState>
      </div>
    );
  }

  const { q, category: cat, sort, letter, colour, scope } = dealerPromoListing(viewer, {
    q: params.q,
    category: params.cat,
    sort: params.sort,
    letter: params.letter,
    colour: params.colour,
  });
  const limit = firstBatchSize(params.n, DEALER_PAGE, DEALER_MAX_FIRST);

  const [{ cards, hasMore, total }, categories, availableLetters, colours] = await Promise.all([
    listDealerCatalogue(viewer, { promo: true, q, category: cat || undefined, sort, letter, colour, inStock: true, limit, withTotal: true }),
    dealerCategories(null, true),
    sort === 'name' ? dealerLetters({ promo: true, q, category: cat || undefined, colour, inStock: true }) : ([] as CatalogueLetter[]),
    dealerColours(viewer, { promo: true, category: cat || undefined }),
  ]);

  const current = { q, cat, sort: sort === 'newest' ? '' : sort, letter: letter ?? '', colour: colour ?? '' };
  const href = (next: Params) => {
    const merged = { ...current, ...next };
    const query = new URLSearchParams(Object.entries(merged).filter((e): e is [string, string] => !!e[1])).toString();
    return query ? `/dealer/promotions?${query}` : '/dealer/promotions';
  };
  const letterSet = new Set(availableLetters);
  const stripLetters: CatalogueLetter[] = letterSet.has('#') || letter === '#' ? [...CATALOGUE_ALPHA, '#'] : [...CATALOGUE_ALPHA];
  const showLetterStrip = sort === 'name' && (availableLetters.length > 0 || Boolean(letter));

  return (
    <div className="flex flex-col gap-5">
      <DealerWatermark viewer={viewer} />
      <PromoStockRefresher />

      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="page-title">{promoTitle}</h1>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted tabular-nums">
            <span>
              {total} {total === 1 ? 'model' : 'models'} available
            </span>
            {windowLabel ? (
              <>
                <span aria-hidden className="text-line-strong">
                  ·
                </span>
                <span className="font-medium text-gold-ink">{windowLabel}</span>
              </>
            ) : null}
          </p>
        </div>
        {viewer.hasPrices ? <PriceToggle hidden={viewer.hidden} /> : null}
      </header>

      <CatalogueSearch
        basePath="/dealer/promotions"
        q={q || undefined}
        keep={{ cat: current.cat, sort: current.sort, colour: current.colour }}
        placeholder="Search promotions by name, code or colour…"
        label="Search promotional products"
      />

      <div className="flex flex-col gap-3">
        {categories.length ? (
          <CategoryChipRow
            layoutId="dealer-promo-category-pill"
            active={cat || undefined}
            items={[
              { key: '', label: 'All', href: href({ cat: '', letter: '', n: '' }) },
              ...categories.map((c) => ({ key: c, label: c, href: href({ cat: c, letter: '', n: '' }) })),
            ]}
          />
        ) : null}
        <CatalogueToolbar
          basePath="/dealer/promotions"
          query={current}
          resetKey="n"
          sort={sort}
          sorts={sortChoices(dealerSortAccess(viewer))}
          colours={colours}
          colour={colour}
          inStock
          brands={null}
          hideStockToggle
        />
        {showLetterStrip ? (
          <LetterJumpStrip
            layoutId="dealer-promo-letter"
            active={letter ?? ''}
            items={[
              { key: '', label: 'All', href: href({ letter: '', n: '' }), disabled: false },
              ...stripLetters.map((l) => ({ key: l, label: l, href: href({ letter: l, n: '' }), disabled: !letterSet.has(l) })),
            ]}
          />
        ) : null}
      </div>

      {cards.length ? (
        <DealerGrid
          key={scope}
          scope={scope}
          basePath="/dealer/promotions"
          cards={cards}
          total={total}
          hasMore={hasMore}
          params={{ brand: 'promotions', q: q || undefined, category: cat || undefined, sort: sort === 'newest' ? undefined : sort, letter, colour, stock: 'in' }}
          showBrand={viewer.visibleBrands.length > 1}
        />
      ) : (
        <EmptyState
          icon={<SearchX />}
          title={
            q
              ? `No promotions match “${q}”`
              : colour
                ? `No ${colour} items in promotions right now`
                : letter
                  ? `No promotions starting with “${letter}”`
                  : 'No matching promotions'
          }
          actions={
            <Link href="/dealer/promotions" className={buttonVariants({ variant: 'outline' })}>
              Show all promotions
            </Link>
          }
        >
          Try another filter, or browse all available promotions.
        </EmptyState>
      )}
    </div>
  );
}
