import { stockSummary, type StockSummary } from '@/lib/specs';
import type { ProductListRow } from './product-list-rows';

/** How a list row stands for stock. A hidden or unpublished product is not a stock problem: it reads as in stock. */
export function rowStockSummary(p: ProductListRow): StockSummary {
  if (p.publish_status !== 'PUBLISHED' || !p.is_active) return 'in_stock';
  const activeIds = (p.variants ?? []).map((v) => v.id);
  return stockSummary({ availability: p.availability, out_of_stock_variants: p.outOfStockVariantIds }, activeIds);
}

/** The colours marked out of stock one by one, lower-cased for matching. */
export function rowOosSet(p: ProductListRow): Set<string> {
  return new Set(p.outOfStockVariantIds.map((id) => id.toLowerCase()));
}
