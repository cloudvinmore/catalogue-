import 'server-only';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { assertPriceFree } from '@/lib/price-guard';
import { listProductsForMedia, signThumbPaths } from '@/lib/products';
import { searchKey } from '@/lib/search-normalize';
import { createClient } from '@/lib/supabase/server';
import { readTempMediaStatuses } from './tracker-adapter';
import type { TempMediaLoadResult, TempMediaProductRow } from './types';

/**
 * Loads the strictly price-free product list (`list_products_for_media` RPC selects zero price columns)
 * joined with `temp_marketing_media_status` via the isolated adapter.
 * Verified through `assertPriceFree` before returning.
 */
export async function loadTempMediaProducts(): Promise<TempMediaLoadResult> {
  const supabase = await createClient();
  const [products, tracker] = await Promise.all([listProductsForMedia(), readTempMediaStatuses(supabase)]);
  const thumbs = await signThumbPaths(products.map((p) => p.hero_path).filter((p): p is string => Boolean(p)));

  const items: TempMediaProductRow[] = products.map((p) => {
    const status = tracker.map.get(p.id);
    const brandLabel = formatBrandLabel(p.brand);
    return {
      id: p.id,
      sku: p.sku_code,
      name: p.name,
      brand: p.brand,
      brandLabel,
      categories: p.categories,
      publishStatus: p.publish_status,
      colours: p.colours,
      photos: p.photos,
      thumb: p.hero_path ? (thumbs[p.hero_path] ?? null) : null,
      photoDone: status?.photo_done ?? false,
      detailsPending: status?.details_pending ?? false,
      key: searchKey([p.name, p.sku_code, brandLabel, ...p.categories]),
      updatedAt: p.updated_at,
    };
  });

  return {
    items: assertPriceFree(items, 'temp marketing media'),
    trackerTableReady: tracker.ready,
  };
}
