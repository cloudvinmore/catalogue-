'use client';

import { loadMoreDealerProducts } from '@/app/(dealer-app)/dealer/catalogue/actions';
import { DEALER_GRID, DealerProductCard } from '@/components/dealer/dealer-card';
import { LoadMoreFooter } from '@/components/load-more-footer';
import { useLoadMore } from '@/components/use-load-more';
import type { CatalogueLetter, CatalogueSort } from '@/lib/catalogue-shared';
import type { DealerCard } from '@/lib/dealer/catalogue';
import { DEALER_PAGE } from '@/lib/load-more';

/** The dealer catalogue grid (shared by `/dealer/catalogue` and `/dealer/promotions`). Give it `key={scope}` to reset batches. */
export function DealerGrid({
  scope,
  cards,
  total,
  hasMore,
  params,
  showBrand,
  basePath = '/dealer/catalogue',
}: {
  scope: string;
  cards: DealerCard[];
  total: number;
  hasMore: boolean;
  params: { brand?: string; q?: string; category?: string; sort?: CatalogueSort; letter?: CatalogueLetter; colour?: string; stock?: 'in' };
  showBrand: boolean;
  basePath?: string;
}) {
  const list = useLoadMore({
    scope,
    first: cards,
    total,
    hasMore,
    path: basePath,
    param: 'n',
    load: (offset) => loadMoreDealerProducts({ offset, limit: DEALER_PAGE, ...params }),
  });

  return (
    <>
      <div className={DEALER_GRID}>
        {list.items.map((card, i) => (
          <DealerProductCard key={card.id} card={card} eager={i < 4} showBrand={showBrand} virtualize={false} rise={i % DEALER_PAGE} />
        ))}
      </div>
      {list.hasMore || list.total > DEALER_PAGE ? (
        <LoadMoreFooter shown={list.items.length} total={list.total} hasMore={list.hasMore} pending={list.pending} error={list.error} onMore={list.more} />
      ) : null}
    </>
  );
}
