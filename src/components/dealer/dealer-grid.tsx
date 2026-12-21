'use client';

import { loadMoreDealerProducts } from '@/app/(dealer-app)/dealer/catalogue/actions';
import { DEALER_GRID, DealerProductCard } from '@/components/dealer/dealer-card';
import { LoadMoreFooter } from '@/components/load-more-footer';
import { useLoadMore } from '@/components/use-load-more';
import type { CatalogueLetter, CatalogueSort } from '@/lib/catalogue-shared';
import type { DealerCard } from '@/lib/dealer/catalogue';
import { DEALER_PAGE } from '@/lib/load-more';

/** The dealer catalogue grid. Give it `key={scope}`: another filter, or prices switched on or off, starts again at batch 1. */
export function DealerGrid({ scope, cards, total, hasMore, params, showBrand }: { scope: string; cards: DealerCard[]; total: number; hasMore: boolean; params: { brand?: string; q?: string; category?: string; sort?: CatalogueSort; letter?: CatalogueLetter; colour?: string; stock?: 'in' }; showBrand: boolean }) {
  const list = useLoadMore({
    scope,
    first: cards,
    total,
    hasMore,
    path: '/dealer/catalogue',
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
