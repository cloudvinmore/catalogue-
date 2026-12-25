import { promoProductStockState } from '@/lib/promo-shared';
import { stockSummary, type StockSummary } from '@/lib/specs';
import type { ProductListRow } from './product-list-rows';

/** How a list row stands for stock. A hidden or unpublished product is not a stock problem: it reads as in stock. */
export function rowStockSummary(p: ProductListRow): StockSummary {
  if (p.publish_status !== 'PUBLISHED' || !p.is_active) return 'in_stock';
  if (p.is_promo) return promoProductStockState(p.variants ?? []).summary;
  const activeIds = (p.variants ?? []).map((v) => v.id);
  return stockSummary({ availability: p.availability, out_of_stock_variants: p.outOfStockVariantIds }, activeIds);
}

/** Total remaining pieces across active variants for a Promotions row. */
export function rowPromoTotal(p: ProductListRow): number {
  return promoProductStockState(p.variants ?? []).totalStock;
}

/** The colours marked out of stock one by one (or at 0 promo stock for Promotions rows), lower-cased for matching. */
export function rowOosSet(p: ProductListRow): Set<string> {
  if (p.is_promo) {
    return new Set(promoProductStockState(p.variants ?? []).outOfStockVariantIds.map((id) => id.toLowerCase()));
  }
  return new Set(p.outOfStockVariantIds.map((id) => id.toLowerCase()));
}
