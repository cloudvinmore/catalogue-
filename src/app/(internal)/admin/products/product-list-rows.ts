import 'server-only';
import { getProductForMedia, heroImagePath, listAdminProducts, listProductsForMedia, listPublicVariants, signImagePaths } from '@/lib/products';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { searchKey } from '@/lib/search-normalize';
import type { PublishStatus } from '@/lib/publish';
import type { Brand, VariantRow } from '@/lib/types';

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
  /** Signed address of the first photo. */
  hero: string | null;
  /** Swatches of the colours on sale (full list only). */
  swatches: { id: string; color_name: string; color_hex: string | null }[] | null;
  colours: number;
  /** Colours on sale without a single photo. */
  uncovered: number;
  /** Name, SKU, categories, colour SKUs and colour names, lower-cased. */
  key: string;
  /** The KEY exists only for manage_products: a media-only row must not even carry it. */
  prices?: { dp: number; mrp: number };
};

type Draft = Omit<ProductListRow, 'hero'> & { heroPath: string | null };
type Colour = Pick<VariantRow, 'variant_sku' | 'color_name' | 'images'>;

const keyOf = (p: { name: string; sku_code: string; categories: string[] }, colours: Colour[]) =>
  searchKey([p.name, p.sku_code, ...p.categories, ...colours.flatMap((v) => [v.variant_sku, v.color_name])]);

/** Owner and catalogue editors: base tables, prices included. */
async function pricedRows(): Promise<Draft[]> {
  const list = await listAdminProducts();
  return list.map((p) => {
    const on = p.product_variants.filter((v) => v.is_active);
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
      heroPath: heroImagePath(p.product_variants),
      swatches: on.map((v) => ({ id: v.id, color_name: v.color_name, color_hex: v.color_hex })),
      colours: on.length,
      uncovered: on.filter((v) => !v.images.length).length,
      key: keyOf(p, p.product_variants),
      // A product waiting for pricing has no price yet.
      ...(mrp > 0 ? { prices: { dp: Number(p.dp_price), mrp } } : {}),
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
      heroPath: p.hero_path,
      swatches: null,
      colours: p.colours,
      uncovered: on.filter((v) => !v.images.length).length,
      key: keyOf(p, on),
    };
  });
}

/** `full` = manage_products (which always comes with dealer price). Anyone else gets the price-free reads. */
export async function loadProductRows(full: boolean): Promise<ProductListRow[]> {
  const drafts = full ? await pricedRows() : await mediaRows();
  const urls = await signImagePaths(drafts.flatMap((d) => (d.heroPath ? [d.heroPath] : [])));
  return drafts.map(({ heroPath, ...row }) => ({
    ...row,
    // The printed brand name is searchable too ("vesla sofa").
    key: `${row.key} ${formatBrandLabel(row.brand).toLowerCase()}`,
    hero: heroPath ? (urls[heroPath] ?? null) : null,
  }));
}
