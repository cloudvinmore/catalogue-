import 'server-only';
import { getProductForMedia, heroImagePath, listAdminProducts, listProductsForMedia, listPublicVariants, signThumbPaths } from '@/lib/products';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { round2 } from '@/lib/money';
import { quoteRanks } from '@/lib/quote-hits';
import { searchKey } from '@/lib/search-normalize';
import { outOfStockVariantIds } from '@/lib/specs';
import { needsAngles } from './angles';
import type { PublishStatus } from '@/lib/publish';
import type { Brand, VariantRow } from '@/lib/types';

/** Lightweight colour variant row for `/admin/products` inline stock drawer (full `manage_products` list only). */
export type ProductListVariant = {
  id: string;
  variant_sku: string;
  color_name: string;
  color_hex: string | null;
  thumbUrl: string | null;
  /** Remaining promotional clearance stock (`manage_products` list only; omitted for media-only users). */
  promo_stock?: number | null;
  /** Precomputed variant DP & MRP (`base + price_delta`), ONLY populated on priced `full` rows with `mrp > 0`. */
  prices?: { dp: number; mrp: number };
};

/** One row of /admin/products, ready to filter in the browser. */
export type ProductListRow = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  sub_brand: string | null;
  categories: string[];
  publish_status: PublishStatus;
  is_active: boolean;
  /** True when the model belongs to the Promotions (clearance) catalogue; always false for media-only rows. */
  is_promo: boolean;
  /** Optional physical display floor flag for Promotions models; always false for media-only rows. */
  promo_display_floor: boolean;
  /** Signed address of the first photo. */
  hero: string | null;
  /** Active colour variants with thumbnails (full list only; null for media-only users). */
  variants: ProductListVariant[] | null;
  /** Variant UUIDs individually marked out of stock (`specs.out_of_stock_variants`); always `[]` for media-only users. */
  outOfStockVariantIds: string[];
  colours: number;
  /** Colours on sale without a single photo. */
  uncovered: number;
  /** Photos of the main colour (the first colour on sale when none is marked main). Drives "Needs angles". */
  heroPhotoCount: number;
  /** Place by how often the product is quoted, 0 = most; only set on a live product that needs angles. Never a count or an amount. */
  quoteRank?: number;
  /**
   * `specs.availability` as the product page reads it (an older key counts too). Only the priced list fills it, for the row's
   * stock switch; a media-only row is always null, so nothing about stock reaches that person.
   */
  availability: string | null;
  /** Name, SKU, categories, colour SKUs and colour names, lower-cased. */
  key: string;
  /** The KEY exists only for manage_products: a media-only row must not even carry it. */
  prices?: { dp: number; mrp: number };
};

type Draft = Omit<ProductListRow, 'hero' | 'variants'> & { heroPath: string | null; variantDrafts: ProductListVariant[] | null };
type Colour = Pick<VariantRow, 'variant_sku' | 'color_name' | 'images' | 'is_hero'>;

const keyOf = (p: { name: string; sku_code: string; categories: string[] }, colours: Colour[]) =>
  searchKey([p.name, p.sku_code, ...p.categories, ...colours.flatMap((v) => [v.variant_sku, v.color_name])]);

/** Owner and catalogue editors: base tables, prices included. Only hero photo is signed upfront; variant thumbs load lazily in StockOverlay. */
async function pricedRows(): Promise<Draft[]> {
  const list = await listAdminProducts();
  return list.map((p) => {
    const on = p.product_variants
      .filter((v) => v.is_active)
      .sort((a, b) => Number(b.is_hero) - Number(a.is_hero) || a.variant_sku.localeCompare(b.variant_sku));
    const dp = Number(p.dp_price);
    const mrp = Number(p.mrp_price);
    return {
      id: p.id,
      sku_code: p.sku_code,
      name: p.name,
      brand: p.brand,
      sub_brand: p.sub_brand,
      categories: p.categories,
      publish_status: p.publish_status,
      is_active: p.is_active,
      is_promo: p.is_promo === true,
      promo_display_floor: p.promo_display_floor !== false,
      heroPath: heroImagePath(p.product_variants),
      // Sorted above: main colour first.
      heroPhotoCount: on[0]?.images.length ?? 0,
      variantDrafts: on.map((v) => {
        const delta = Number(v.price_delta ?? 0);
        return {
          id: v.id,
          variant_sku: v.variant_sku,
          color_name: v.color_name,
          color_hex: v.color_hex,
          thumbUrl: null,
          promo_stock: typeof v.promo_stock === 'number' ? v.promo_stock : null,
          ...(mrp > 0 ? { prices: { dp: round2(dp + delta), mrp: round2(mrp + delta) } } : {}),
        };
      }),
      outOfStockVariantIds: outOfStockVariantIds({ out_of_stock_variants: p.out_of_stock_variants }),
      colours: on.length,
      uncovered: on.filter((v) => !v.images.length).length,
      availability: p.availability ?? null,
      key: keyOf(p, p.product_variants),
      // A product waiting for pricing has no price yet.
      ...(mrp > 0 ? { prices: { dp, mrp } } : {}),
    };
  });
}

/**
 * Media-only people. Every read here is a price-free database function or view: no price column is ever selected. Colours of
 * live products come from the view; waiting and hidden products are not in it, so theirs come one product at a time.
 */
async function mediaRows(): Promise<Draft[]> {
  const [list, live] = await Promise.all([listProductsForMedia(), listPublicVariants()]);
  const colours = new Map<string, Colour[]>();
  for (const v of live) {
    const of = colours.get(v.product_id);
    if (of) of.push(v);
    else colours.set(v.product_id, [v]);
  }
  const unseen = list.filter((p) => p.colours > 0 && !colours.has(p.id));
  for (let i = 0; i < unseen.length; i += 12) {
    await Promise.all(
      unseen.slice(i, i + 12).map(async (p) => {
        const detail = await getProductForMedia(p.id);
        if (detail) colours.set(p.id, detail.variants.filter((v) => v.is_active));
      }),
    );
  }
  return list.map((p) => {
    const on = colours.get(p.id) ?? [];
    return {
      id: p.id,
      sku_code: p.sku_code,
      name: p.name,
      brand: p.brand,
      sub_brand: null,
      categories: p.categories,
      publish_status: p.publish_status,
      is_active: p.is_active,
      is_promo: false,
      promo_display_floor: false,
      heroPath: p.hero_path,
      heroPhotoCount: (on.find((v) => v.is_hero) ?? on[0])?.images?.length ?? 0,
      variantDrafts: null,
      outOfStockVariantIds: [],
      colours: p.colours,
      uncovered: on.filter((v) => !v.images.length).length,
      availability: null,
      key: keyOf(p, on),
    };
  });
}

/** `full` = manage_products (which always comes with dealer price). Anyone else gets the price-free reads. */
export async function loadProductRows(full: boolean): Promise<ProductListRow[]> {
  const drafts = full ? await pricedRows() : await mediaRows();
  // The caller (the page) has checked media rights, which quoteRanks needs.
  const ranks = drafts.some(needsAngles) ? await quoteRanks() : new Map<string, number>();
  // Sign only hero photos upfront; StockOverlay fetches variant thumbs on demand when opened.
  const urls = await signThumbPaths(drafts.flatMap((d) => (d.heroPath ? [d.heroPath] : [])));
  return drafts.map(({ heroPath, variantDrafts, ...row }) => ({
    ...row,
    ...(needsAngles(row) ? { quoteRank: ranks.get(row.id) ?? ranks.size } : {}),
    // The printed brand name is searchable too ("vesla sofa").
    key: `${row.key} ${formatBrandLabel(row.brand).toLowerCase()}`,
    hero: heroPath ? (urls[heroPath] ?? null) : null,
    variants: variantDrafts,
  }));
}

