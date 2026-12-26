'use client';

import { loadMoreCatalogueProducts } from '@/app/(internal)/catalogue/actions';
import { LoadMoreFooter } from '@/components/load-more-footer';
import { ProductCard } from '@/components/product-card';
import { useLoadMore } from '@/components/use-load-more';
import type { CatalogueCard, CatalogueLetter, CatalogueSort } from '@/lib/catalogue-shared';
import { CATALOGUE_PAGE } from '@/lib/load-more';

/** The address's own filters, sent back as they are. Brand, price access and lock are decided again on the server. */
export type CatalogueParams = { brandParam?: string; q?: string; category?: string; sort?: CatalogueSort; letter?: CatalogueLetter; colour?: string; stock?: 'in' };

/** The staff catalogue grid (shared by `/catalogue` and `/promotions`). Give it `key={scope}` so filter changes start fresh. */
export function CatalogueGrid({
  scope,
  cards,
  total,
  hasMore,
  params,
  showBrand,
  showCode = false,
  basePath = '/catalogue',
}: {
  scope: string;
  cards: CatalogueCard[];
  total: number;
  hasMore: boolean;
  params: CatalogueParams;
  showBrand: boolean;
  showCode?: boolean;
  basePath?: string;
}) {
  const list = useLoadMore({
    scope,
    first: cards,
    total,
    hasMore,
    path: basePath,
    param: 'show',
    load: (offset) => loadMoreCatalogueProducts({ offset, limit: CATALOGUE_PAGE, ...params }),
  });

  return (
    <>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-5 sm:gap-y-8 lg:gap-x-6 lg:gap-y-10 xl:grid-cols-4">
        {list.items.map((c, i) => (
          // The stagger counts within a batch, so an appended batch rises like the first one did.
          <li key={c.id} className="card-rise above-mark flex" style={{ '--i': i % CATALOGUE_PAGE } as React.CSSProperties}>
            <ProductCard card={c} eager={i < 4} showBrand={showBrand} showCode={showCode} virtualize={false} />
          </li>
        ))}
      </ul>
      {list.hasMore || list.total > CATALOGUE_PAGE ? (
        <LoadMoreFooter shown={list.items.length} total={list.total} hasMore={list.hasMore} pending={list.pending} error={list.error} onMore={list.more} />
      ) : null}
    </>
  );
}
