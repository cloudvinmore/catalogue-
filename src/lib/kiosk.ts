import 'server-only';
import { brandsForView, type BrandView } from '@/lib/catalogue-shared';
import type { Viewer } from '@/lib/catalogue';
import { lockedBrandView } from '@/lib/catalogue';
import {
  resolveSlideshowPool,
  type RawProductForSlideshow,
  type RawVariantForSlideshow,
  type SlideshowMrpEntry,
} from '@/lib/kiosk-resolve';
import type {
  ShowcasePayload,
  ShowcaseSlide,
  SlideshowFilter,
  SlideshowPreviewPayload,
} from '@/lib/kiosk-shared';
import { assertNoDealerPrice, assertPriceFree } from '@/lib/price-guard';
import { signImagePaths } from '@/lib/products';
import { createClient } from '@/lib/supabase/server';

/*
 * What the showroom slideshow (/kiosk) and the idle showcase read.
 *
 * Price-free by construction for EVERY role on slide output (`products_public` / `product_variants_public`
 * + `assertPriceFree`). For the setup dialog's optional MRP range filter ONLY:
 *   1. Applied strictly when `viewer.priced` is true (already excludes missing `view_mrp` and Present without prices).
 *   2. When unpriced, dropped before any query and NO `mrp` key exists in the preview payload.
 *   3. Reads `products_mrp` + `product_variants.price_delta` only (`dp_price` and raw `products` are NEVER touched).
 *   4. Only product IDs leave the MRP step; slides still come solely from the price-free views and pass `assertPriceFree`.
 */

const IDLE_SHOWCASE_LIMIT = 36;
const PAGE_SIZE = 1000;

async function fetchPermittedCatalogRows(
  lockedBrand: BrandView | null,
): Promise<{ products: RawProductForSlideshow[]; variants: RawVariantForSlideshow[] }> {
  const supabase = await createClient();
  const products: RawProductForSlideshow[] = [];

  for (let from = 0; ; from += PAGE_SIZE) {
    let query = supabase
      .from('products_public')
      .select('id, name, brand, sub_brand, categories, description, specs, pieces_per_set, tags, created_at, updated_at')
      .order('updated_at', { ascending: false })
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    if (lockedBrand === 'PROMO') {
      query = query.eq('is_promo', true);
    } else {
      query = query.eq('is_promo', false);
      if (lockedBrand) query = query.in('brand', brandsForView(lockedBrand));
    }
    const { data, error } = await query;
    if (error) {
      console.error('[kiosk] products_public', error.code, error.message);
      return { products: [], variants: [] };
    }
    const batch = (data ?? []) as RawProductForSlideshow[];
    products.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  if (!products.length) return { products: [], variants: [] };

  const permittedIds = new Set(products.map((p) => p.id));
  const variants: RawVariantForSlideshow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('product_variants_public')
      .select('id, product_id, color_name, color_hex, images, is_hero, is_active')
      .order('is_hero', { ascending: false })
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) {
      console.error('[kiosk] product_variants_public', error.code, error.message);
      return { products: [], variants: [] };
    }
    const batch = (data ?? []) as RawVariantForSlideshow[];
    for (const v of batch) {
      if (permittedIds.has(v.product_id)) variants.push(v);
    }
    if (batch.length < PAGE_SIZE) break;
  }

  return { products, variants };
}

/**
 * MRP Guard #1 & #3: ONLY runs when `viewer.priced === true`.
 * Reads `products_mrp` (no `dp_price` column) and `product_variants.price_delta` only.
 * Never touches `dp_price` or the base `products` table.
 */
async function fetchMrpMapForPricedViewer(
  viewer: Viewer,
  permittedIds: ReadonlySet<string>,
): Promise<Map<string, SlideshowMrpEntry> | undefined> {
  if (!viewer.priced) return undefined;
  const supabase = await createClient();
  const map = new Map<string, SlideshowMrpEntry>();

  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('products_mrp')
      .select('id, mrp_price')
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) {
      console.error('[kiosk] products_mrp', error.code, error.message);
      return undefined;
    }
    const batch = (data ?? []) as { id: string; mrp_price: number | string | null }[];
    for (const row of batch) {
      if (!permittedIds.has(row.id) || row.mrp_price == null) continue;
      const num = Number(row.mrp_price);
      if (Number.isFinite(num)) {
        map.set(row.id, { mrpPrice: num, variantDeltas: new Map() });
      }
    }
    if (batch.length < PAGE_SIZE) break;
  }

  if (!map.size) return map;

  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('product_variants')
      .select('id, product_id, price_delta')
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    if (error) {
      console.error('[kiosk] product_variants delta', error.code, error.message);
      return map;
    }
    const batch = (data ?? []) as { id: string; product_id: string; price_delta: number | string | null }[];
    for (const v of batch) {
      const entry = map.get(v.product_id);
      if (!entry) continue;
      const delta = Number(v.price_delta ?? 0);
      if (Number.isFinite(delta)) entry.variantDeltas.set(v.id, delta);
    }
    if (batch.length < PAGE_SIZE) break;
  }

  return map;
}

/** Shared server resolver used by filter options, live count, Start validation, and /kiosk playback. */
export async function resolveSlideshow(viewer: Viewer, rawFilter: unknown) {
  const lockedBrand = lockedBrandView(viewer);
  const { products, variants } = await fetchPermittedCatalogRows(lockedBrand);
  const mrpMap =
    viewer.priced && products.length > 0
      ? await fetchMrpMapForPricedViewer(viewer, new Set(products.map((p) => p.id)))
      : undefined;
  return resolveSlideshowPool(
    products,
    variants,
    rawFilter,
    { lockedBrand, priced: viewer.priced },
    mrpMap,
  );
}

/** Options + exact live count for the slideshow setup dialog. Strictly omits `mrp` when unpriced. */
export async function getSlideshowPreview(
  viewer: Viewer,
  rawFilter: unknown,
): Promise<{ filter: SlideshowFilter; preview: SlideshowPreviewPayload }> {
  const resolved = await resolveSlideshow(viewer, rawFilter);
  const safePreview = viewer.priced
    ? assertNoDealerPrice(resolved.preview, 'slideshow-preview')
    : assertPriceFree(resolved.preview, 'slideshow-preview');
  return { filter: resolved.filter, preview: safePreview };
}

export type KioskLoadResult = {
  slides: ShowcaseSlide[];
  total: number;
  multiBrand: boolean;
  hasActiveFilter: boolean;
};

function hasAnyFilterActive(f: SlideshowFilter): boolean {
  return (
    f.brand !== 'ALL' ||
    f.categories.length > 0 ||
    f.colour !== null ||
    f.availability.length > 0 ||
    f.recentlyAdded ||
    f.tags.length > 0 ||
    Boolean(f.mrp && (f.mrp.min != null || f.mrp.max != null))
  );
}

/**
 * Slideshow playback loader for `/kiosk`. Uses the exact same resolver as the setup preview,
 * signs each selected product's chosen colour photo, and passes `assertPriceFree` unconditionally.
 */
export async function getKioskSlides(
  viewer: Viewer,
  rawFilter: unknown = null,
): Promise<KioskLoadResult> {
  const resolved = await resolveSlideshow(viewer, rawFilter);
  if (!resolved.entries.length) {
    return {
      slides: [],
      total: 0,
      multiBrand: false,
      hasActiveFilter: hasAnyFilterActive(resolved.filter),
    };
  }

  const urls = await signImagePaths(resolved.entries.map((e) => e.photoPath));
  const slides: ShowcaseSlide[] = [];
  const signedBrands = new Set<string>();

  for (const e of resolved.entries) {
    const url = urls[e.photoPath];
    if (!url) continue;
    signedBrands.add(e.brand);
    slides.push({
      key: `${e.productId}:${e.variantId}`,
      name: e.name,
      brand: e.brand,
      subBrand: e.subBrand,
      category: e.category,
      description: e.description,
      url,
      colours: e.colours,
      highlights: e.highlights,
    });
  }

  return {
    slides: assertPriceFree(slides, 'kiosk'),
    total: slides.length,
    multiBrand: signedBrands.size > 1,
    hasActiveFilter: hasAnyFilterActive(resolved.filter),
  };
}

/**
 * The idle showcase keeps its own rule intact: newest qualifying products of the current
 * catalogue (`view`), with NO slideshow filters applied. Price-free for every role.
 */
export async function getShowcase(view: BrandView): Promise<ShowcasePayload> {
  const { products, variants } = await fetchPermittedCatalogRows(view);
  const resolved = resolveSlideshowPool(
    products,
    variants,
    null,
    { lockedBrand: view, priced: false },
  );
  const entries = resolved.entries.slice(0, IDLE_SHOWCASE_LIMIT);
  const urls = await signImagePaths(entries.map((e) => e.photoPath));
  const slides: ShowcaseSlide[] = entries.flatMap((e): ShowcaseSlide[] => {
    const url = urls[e.photoPath];
    if (!url) return [];
    return [
      {
        key: `${e.productId}:${e.variantId}`,
        name: e.name,
        brand: e.brand,
        subBrand: e.subBrand,
        category: e.category,
        description: e.description,
        url,
        colours: e.colours,
        highlights: e.highlights,
      },
    ];
  });
  return assertPriceFree({ view, slides }, 'showcase');
}
