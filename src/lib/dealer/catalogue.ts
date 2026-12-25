import 'server-only';
import { createHash } from 'node:crypto';
import { createClient } from '@/lib/supabase/server';
import { assertPriceFree, guardPricePayload } from '@/lib/price-guard';
import { sanitizeSearch } from '@/lib/products';
import { CURRENCY_TEXT_RE, dedupeUuids, sanitizeSpecs } from '@/lib/lookbook';
import type { LookbookProduct } from '@/lib/lookbook-shared';
import { SEARCH_POOL, SEARCH_RANK_LIMIT, alternateSearch, rankHits, searchFilter } from '@/lib/search-normalize';
import { INTERNAL_SPEC_KEYS, inColourOrder, isOutOfStock, isVariantOutOfStock, outOfStockVariantIds, stockSummary, type StockSummary } from '@/lib/specs';
import {
  collectStartingLetters,
  isPriceSort,
  parseBrand,
  parseBrandView,
  parseCatalogueLetter,
  parseCatalogueSort,
  parseColourParam,
  parseStockParam,
  type CatalogueLetter,
  type CatalogueSort,
  type ColourOption,
  type SortAccess,
} from '@/lib/catalogue-shared';
import { dealerPromoStockState } from '@/lib/promo-shared';
import { NO_PRODUCT, OUT_OF_STOCK_SPECS, colourProductIds, listColourOptions } from '@/lib/catalogue-filters';
import { cachedPool, closestIds, type FuzzyCandidate } from '@/lib/fuzzy-match';
import type { DisplayPrice, SearchHit, Swatch } from '@/lib/catalogue-shared';
import type { Brand } from '@/lib/types';
import { noteRpcFallback } from '@/lib/rpc-fallback';
import { signDealerImages, signDealerThumbs } from './media';
import { dealerProductRef } from './trace-code';
import { dealerPayloadAccess, type DealerViewer } from './viewer';
import { loadDealerExtras } from '@/lib/product-extras';
import type { ProductExtras } from '@/lib/product-extras-shared';

/*
 * The only product reads of the dealer portal: `dealer_products` and `dealer_variants` with the dealer's own session (031).
 * Price columns are selected only when `viewer.showPrices`, so a hidden or price-less screen carries no price key at all,
 * and everything leaving here passes the display-price guard.
 */

export type DealerCard = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  heroUrl: string | null;
  swatches: Swatch[];
  /** This login's catalogue reference for the product (`trace-code.ts`), priced or not. */
  ref: string;
  /** `specs.availability`, only when the product records one. "Out of stock" puts the veil and placard on the tile (`OutOfStockCardOverlay`). */
  availability?: string;
  /** Per-colour stock state across active variants (omitted when `'in_stock'`). */
  stockState?: StockSummary;
  /** The colour code in the photo, when the product would open on another one (`?color=`). */
  openColour?: string;
  price?: DisplayPrice;
  /** 068: Promotions clearance flags (omitted on regular products; count strictly omitted unless Owner turned it on). */
  isPromo?: boolean;
  promoInStock?: boolean;
  promoStockVisible?: number;
};

export type DealerVariant = {
  id: string;
  variant_sku: string;
  color_name: string;
  color_hex: string | null;
  is_hero: boolean;
  images: string[];
  price?: DisplayPrice;
  /** 068: dealer-safe promo availability (boolean only by default; count strictly omitted unless Owner enabled it). */
  promoInStock?: boolean;
  promoStockVisible?: number;
};

export type DealerProduct = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  sub_brand: string | null;
  categories: string[];
  description: string | null;
  specs: Record<string, string>;
  manufacturer_info: string | null;
  pieces_per_set: number;
  /** Active variant UUIDs individually marked out of stock (`specs.out_of_stock_variants`), omitted when empty. */
  outOfStockVariantIds?: string[];
  /** 068: true when this product belongs to the Promotions clearance pool. */
  isPromo?: boolean;
  variants: DealerVariant[];
  extras?: ProductExtras;
};

const CARD_COLS = 'id, sku_code, name, brand, is_promo';
const LIST_COLS = `${CARD_COLS}, availability:specs->>availability, out_of_stock_variants:specs->out_of_stock_variants`;
const DETAIL_COLS = 'id, sku_code, name, brand, sub_brand, categories, description, specs, manufacturer_info, pieces_per_set, is_promo';
const VARIANT_COLS = 'id, product_id, variant_sku, color_name, color_hex, images, is_hero, promo_in_stock, promo_stock_visible';
const PRICE_COLS = 'price, price_label, gst_included';

const columns = (viewer: DealerViewer, base: string) => (viewer.showPrices ? `${base}, ${PRICE_COLS}` : base);

type Row = Record<string, unknown> & { id: string };
type VariantRow = Row & {
  product_id: string;
  variant_sku: string;
  color_name: string;
  color_hex: string | null;
  images: string[];
  is_hero: boolean;
  promo_in_stock?: boolean | null;
  promo_stock_visible?: number | null;
};

function toPrice(row: Row): DisplayPrice | null {
  if (row.price == null || row.price_label == null) return null;
  return { amount: Number(row.price), label: row.price_label as DisplayPrice['label'], taxIncluded: row.gst_included === true };
}

async function variantsOf(supabase: Awaited<ReturnType<typeof createClient>>, ids: string[]) {
  const byProduct = new Map<string, VariantRow[]>();
  if (!ids.length) return byProduct;
  const { data, error } = await supabase.from('dealer_variants').select(VARIANT_COLS).in('product_id', ids).order('is_hero', { ascending: false }).order('variant_sku');
  if (error) throw new Error(error.message);
  for (const v of (data ?? []) as unknown as VariantRow[]) byProduct.set(v.product_id, [...(byProduct.get(v.product_id) ?? []), v]);
  return byProduct;
}

const heroPath = (variants: VariantRow[] = [], oosSet?: ReadonlySet<string>) => {
  const inStock = oosSet && oosSet.size ? variants.filter((v) => !oosSet.has(v.id.toLowerCase())) : variants;
  return (
    inStock.find((v) => v.is_hero && v.images.length) ??
    inStock.find((v) => v.images.length) ??
    variants.find((v) => v.is_hero && v.images.length) ??
    variants.find((v) => v.images.length)
  )?.images[0] ?? null;
};

async function variantMatches(supabase: Awaited<ReturnType<typeof createClient>>, term: string) {
  const { data } = await supabase.from('dealer_variants').select('product_id, variant_sku').or(`variant_sku.ilike.%${term}%,color_name.ilike.%${term}%`).limit(60);
  return (data ?? []) as { product_id: string; variant_sku: string }[];
}

/** `offset` / `withTotal`: "Show more" reads only the next batch, and how many there are in all. */
export type DealerQuery = { brand?: Brand | null; promo?: boolean; /** Only these (the wishlist). */ ids?: string[]; /** Leave this product out ("Similar products"). */ excludeId?: string; q?: string; category?: string; sort?: CatalogueSort; letter?: CatalogueLetter; colour?: string; inStock?: boolean; limit: number; offset?: number; withTotal?: boolean };

/**
 * What `/dealer/catalogue` lists for its address (regular brands ONLY — Promotions lives at `/dealer/promotions`).
 * A brand outside the firm's list is dropped. `scope` names the login, whether prices are on, the firm's brands and filters.
 */
export function dealerListing(viewer: DealerViewer, params: { brand?: string; q?: string; category?: string; sort?: string; letter?: string; colour?: string; stock?: string }) {
  const { me } = viewer.context;
  const askedView = parseBrandView(params.brand);
  const promo = askedView === 'PROMO' && viewer.promoOpen && viewer.promoCount > 0;
  // `?brand=vesla` (the address word) or an older `?brand=WESTLA`: both name the same brand
  const wanted = promo ? null : parseBrand(params.brand);
  const brand = wanted ? (viewer.visibleBrands.find((b) => b === wanted) ?? null) : null;
  const q = (typeof params.q === 'string' ? params.q : '').slice(0, 60).trim();
  const category = (typeof params.category === 'string' ? params.category : '').slice(0, 60);
  // Price orders only while this login is shown prices: never a NO_PRICE firm or login, never with Hide prices on.
  const sort = parseCatalogueSort(params.sort, dealerSortAccess(viewer));
  const letter = sort === 'name' ? parseCatalogueLetter(params.letter) : undefined;
  const colour = parseColourParam(params.colour);
  const inStock = parseStockParam(params.stock);
  const scope = createHash('sha256')
    .update(JSON.stringify(['ref', me.code, viewer.showPrices, viewer.priceLabel, viewer.visibleBrands, viewer.catalogueStamp, promo, brand, q, category, sort, letter ?? '', colour?.toLowerCase() ?? '', inStock]))
    .digest('base64url')
    .slice(0, 22);
  return { brand, promo, q, category, sort, letter, colour, inStock, scope };
}

/** What `/dealer/promotions` lists (exclusively in-stock promo products for this firm). */
export function dealerPromoListing(viewer: DealerViewer, params: { q?: string; category?: string; sort?: string; letter?: string; colour?: string }) {
  return dealerListing(viewer, { ...params, brand: 'promotions', stock: 'in' });
}

/** What a dealer screen may order by: no Recently updated (staff only); price orders only while prices are shown. */
export const dealerSortAccess = (viewer: DealerViewer): SortAccess => ({ priced: viewer.showPrices, updated: false });

/** The colours on offer in this dealer's catalogue (one brand or all their brands, or Promotions, optionally one category). No price column. */
export async function dealerColours(viewer: DealerViewer, opts: { brand?: Brand | null; promo?: boolean; category?: string }): Promise<ColourOption[]> {
  return listColourOptions(
    await createClient(),
    { products: 'dealer_products', variants: 'dealer_variants' },
    opts.promo ? { promo: true, category: opts.category } : { brands: opts.brand ? [opts.brand] : viewer.visibleBrands, category: opts.category },
  );
}

/** Distinct starting letters (`dealer_products` names only, zero prices, Migration 055 rules automatic). */
export async function dealerLetters(opts: { brand?: Brand | null; promo?: boolean; q?: string; category?: string; colour?: string; inStock?: boolean }): Promise<CatalogueLetter[]> {
  const supabase = await createClient();
  const term = sanitizeSearch(opts.q);
  if (!term) {
    const rpcRes = opts.promo
      ? await supabase.rpc('dealer_promo_letters', {
          p_category: opts.category ?? null,
          p_colour: opts.colour ?? null,
          p_in_stock: Boolean(opts.inStock),
        })
      : await supabase.rpc('dealer_catalogue_letters', {
          p_brand: opts.brand ?? null,
          p_category: opts.category ?? null,
          p_colour: opts.colour ?? null,
          p_in_stock: Boolean(opts.inStock),
        });
    if (!rpcRes.error && Array.isArray(rpcRes.data)) {
      return collectStartingLetters((rpcRes.data as { letter: string }[]).map((r) => ({ name: r.letter })));
    }
    noteRpcFallback(opts.promo ? 'dealer_promo_letters' : 'dealer_catalogue_letters', rpcRes.error);
  }
  const colourIds = opts.colour ? await colourProductIds(supabase, 'dealer_variants', opts.colour) : null;
  const run = async (word: string) => {
    const matches = word ? await variantMatches(supabase, word) : [];
    let q = supabase.from('dealer_products').select('name').eq('is_promo', Boolean(opts.promo));
    if (!opts.promo && opts.brand) q = q.eq('brand', opts.brand);
    if (opts.category) q = q.contains('categories', [opts.category]);
    if (colourIds) q = q.in('id', colourIds.length ? colourIds : [NO_PRODUCT]);
    if (opts.inStock) q = q.not('specs', 'cs', OUT_OF_STOCK_SPECS);
    if (word) q = q.or(searchFilter(word, matches.map((m) => m.product_id)));
    const { data, error } = await q.limit(2000);
    if (error) throw new Error(error.message);
    return (data ?? []) as { name: string }[];
  };
  let rows = await run(term);
  const alt = term && rows.length === 0 ? alternateSearch(term) : null;
  if (alt) rows = await run(alt);
  return collectStartingLetters(rows);
}

/** Defaults to new arrivals (`created_at`); 'name' sorts A–Z; price orders only while prices are shown. Brands outside the firm's list are absent from the view, so `brand` can only narrow. */
export async function listDealerCatalogue(viewer: DealerViewer, query: DealerQuery): Promise<{ cards: DealerCard[]; hasMore: boolean; total: number }> {
  const supabase = await createClient();
  const offset = query.offset ?? 0;
  // Never ordered by price unless this request shows prices (a caller passing a price order otherwise gets New arrivals).
  const sort: CatalogueSort = query.sort && isPriceSort(query.sort) && !viewer.showPrices ? 'newest' : query.sort === 'updated' ? 'newest' : (query.sort ?? 'newest');
  // Dealer auto-hide sold-out rule: in `/dealer/promotions` (`query.promo === true`), ALWAYS hide 0-stock promo products.
  const [colourIds, inStockPromoIds] = await Promise.all([
    query.colour ? colourProductIds(supabase, 'dealer_variants', query.colour) : Promise.resolve(null),
    query.promo
      ? supabase
          .from('dealer_variants')
          .select('product_id')
          .eq('promo_in_stock', true)
          .limit(5000)
          .then((r) => [...new Set(((r.data ?? []) as { product_id: string }[]).map((v) => v.product_id))])
      : Promise.resolve(null),
  ]);
  const run = async (term: string) => {
    const matches = term ? await variantMatches(supabase, term) : [];
    // The rows and the count are narrowed by the same filters (strict pool separation except explicit ID lists like Wishlist).
    const matching = (cols: string, options?: { count: 'exact'; head: true }) => {
      let q = supabase.from('dealer_products').select(cols, options);
      if (query.promo) {
        q = q.eq('is_promo', true);
      } else if (!query.ids) {
        q = q.eq('is_promo', false);
        if (query.brand) q = q.eq('brand', query.brand);
      } else if (query.brand) {
        q = q.eq('brand', query.brand);
      }
      if (query.excludeId) q = q.neq('id', query.excludeId);
      if (query.ids) q = q.in('id', query.ids.length ? query.ids : [NO_PRODUCT]);
      if (query.category) q = q.contains('categories', [query.category]);
      if (query.letter) q = query.letter === '#' ? q.not('name', 'imatch', '^[a-z]') : q.ilike('name', `${query.letter}%`);
      if (colourIds) q = q.in('id', colourIds.length ? colourIds : [NO_PRODUCT]);
      if (inStockPromoIds) q = q.in('id', inStockPromoIds.length ? inStockPromoIds : [NO_PRODUCT]);
      if (query.inStock || query.promo) q = q.not('specs', 'cs', OUT_OF_STOCK_SPECS);
      if (term) q = q.or(searchFilter(term, matches.map((m) => m.product_id)));
      return q;
    };
    // A search in the default order: the code and the names that match come first, then the rest, newest first as before.
    if (term && sort === 'newest') {
      const pool = await matching('id, sku_code, name, availability:specs->>availability').order('created_at', { ascending: false }).order('name').order('id').limit(SEARCH_RANK_LIMIT);
      if (pool.error) throw new Error(pool.error.message);
      const ranked = rankHits((pool.data ?? []) as unknown as { id: string; sku_code: string; name: string; availability: string | null }[], term, matches);
      const ids = ranked.slice(offset, offset + query.limit + 1).map((r) => r.id);
      const picked = ids.length ? await matching(columns(viewer, LIST_COLS)).in('id', ids) : null;
      if (picked?.error) throw new Error(picked.error.message);
      const rows = ((picked?.data ?? []) as unknown as (Record<string, unknown> & { id: string })[]).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
      return { rows: rows as unknown as Row[], total: query.withTotal ? ranked.length : null };
    }
    // One row more than asked says whether there is more.
    let slice = matching(columns(viewer, LIST_COLS));
    if (sort === 'newest') slice = slice.order('created_at', { ascending: false });
    else if (isPriceSort(sort)) slice = slice.order('price', { ascending: sort === 'price-asc', nullsFirst: false });
    slice = slice.order('name').order('id').range(offset, offset + query.limit);
    const [{ data, error }, counted] = await Promise.all([slice, query.withTotal ? matching('id', { count: 'exact', head: true }) : null]);
    if (error || counted?.error) throw new Error((error ?? counted!.error)!.message);
    return { rows: (data ?? []) as unknown as Row[], total: counted?.count ?? null };
  };
  const term = sanitizeSearch(query.q);
  let found = await run(term);
  const alt = term && (found.total ?? found.rows.length) === 0 ? alternateSearch(term) : null;
  if (alt) found = await run(alt);

  const page = found.rows.slice(0, query.limit);
  const variants = await variantsOf(supabase, page.map((r) => r.id));
  // The colour on the tile: the one asked for by the Colour filter, else the first in the shared order that has a photo.
  const asked = query.colour?.toLowerCase();
  const heroes = new Map<string, VariantRow | undefined>();
  const heroPaths = new Map<string, string | null>();
  for (const r of page) {
    const rawVs = variants.get(r.id) ?? [];
    const promo = r.is_promo === true;
    const mergedOos = promo
      ? [...new Set([...outOfStockVariantIds({ out_of_stock_variants: r.out_of_stock_variants }), ...dealerPromoStockState(rawVs, viewer.promoShowCount).outOfStockVariantIds])]
      : r.out_of_stock_variants;
    const vs = inColourOrder({ out_of_stock_variants: mergedOos }, rawVs);
    variants.set(r.id, vs);
    const shown = (asked && vs.find((v) => v.color_name.toLowerCase() === asked && v.images.length)) || vs.find((v) => v.images.length);
    heroes.set(r.id, shown);
    heroPaths.set(r.id, shown?.images[0] ?? null);
  }
  const urls = await signDealerThumbs([...heroPaths.values()].filter((p): p is string => !!p));

  const cards = page.map((r) => {
    const vs = variants.get(r.id) ?? [];
    const promo = r.is_promo === true;
    const promoState = promo ? dealerPromoStockState(vs, viewer.promoShowCount) : null;
    const rawSpecs = { availability: r.availability, out_of_stock_variants: r.out_of_stock_variants };
    const wholeOut = promo ? Boolean(promoState?.soldOut || isOutOfStock(r.availability)) : isOutOfStock(r.availability);
    const oosSet = new Set([...outOfStockVariantIds(rawSpecs), ...(promoState?.outOfStockVariantIds ?? [])]);
    const summary = promo ? (wholeOut ? 'out_of_stock' : (promoState?.summary ?? 'in_stock')) : stockSummary(rawSpecs, vs.map((v) => v.id));
    const hero = heroPaths.get(r.id) ?? null;
    const card: DealerCard = {
      id: r.id,
      sku_code: r.sku_code as string,
      name: r.name as string,
      brand: r.brand as Brand,
      heroUrl: hero ? (urls[hero] ?? null) : null,
      swatches: vs.map((v) => ({
        name: v.color_name,
        hex: v.color_hex,
        ...(wholeOut || oosSet.has(v.id.toLowerCase()) ? { outOfStock: true } : {}),
      })),
      ref: dealerProductRef(viewer.context.me.code, r.id),
    };
    if (typeof r.availability === 'string' && r.availability) card.availability = r.availability;
    if (summary !== 'in_stock') card.stockState = summary;
    if (promo && promoState) {
      card.isPromo = true;
      card.promoInStock = promoState.inStock;
      if (viewer.promoShowCount && promoState.visibleTotal !== undefined) card.promoStockVisible = promoState.visibleTotal;
    }
    const shown = heroes.get(r.id);
    if (shown && shown !== vs[0]) card.openColour = shown.variant_sku;
    const price = viewer.showPrices ? toPrice(r) : null;
    if (price) card.price = price;
    return card;
  });
  return { cards: guardPricePayload(cards, dealerPayloadAccess(viewer), 'dealer catalogue'), hasMore: found.rows.length > query.limit, total: found.total ?? offset + page.length };
}

/**
 * Dealer Home shelf read: excludes both `specs.availability = 'Out of stock'` (in SQL via `inStock: true`) and products where every
 * active colour variant is marked out of stock (`stockState === 'out_of_stock'`). Partial-OOS products stay included (hero already
 * prefers an in-stock colour). Over-fetches and loops so the shelf fills cleanly to `limit` without empty slots.
 */
export async function listDealerCatalogueInStock(viewer: DealerViewer, opts: Pick<DealerQuery, 'brand' | 'promo' | 'category' | 'excludeId' | 'sort' | 'limit'>): Promise<DealerCard[]> {
  const picked: DealerCard[] = [];
  const batchSize = Math.max(opts.limit + 4, 16);
  let offset = 0;
  for (let round = 0; round < 5 && picked.length < opts.limit; round++) {
    const { cards, hasMore } = await listDealerCatalogue(viewer, { ...opts, inStock: true, limit: batchSize, offset });
    for (const c of cards) {
      if (c.stockState !== 'out_of_stock' && !isOutOfStock(c.availability)) picked.push(c);
      if (picked.length >= opts.limit) break;
    }
    if (!hasMore) break;
    offset += batchSize;
  }
  return picked;
}

/** Categories of what this dealer can see (optionally one brand or Promotions), most pieces first. Uses `062` / `068` RPC with fallback. */
export async function dealerCategories(brand?: Brand | null, promo = false): Promise<string[]> {
  const supabase = await createClient();
  const rpcRes = promo
    ? await supabase.rpc('dealer_promo_categories')
    : await supabase.rpc('dealer_catalogue_categories', { p_brand: brand ?? null });
  if (!rpcRes.error && Array.isArray(rpcRes.data)) {
    return (rpcRes.data as { category: string }[]).map((r) => r.category);
  }
  let q = supabase.from('dealer_products').select('categories').eq('is_promo', promo).limit(1000);
  if (!promo && brand) q = q.eq('brand', brand);
  const { data } = await q;
  const counts = new Map<string, number>();
  for (const row of (data ?? []) as { categories: string[] }[]) for (const c of row.categories) counts.set(c, (counts.get(c) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c);
}

/** How many designs of each of these brands this login can see. Uses `062` single-pass RPC with fallback. */
export async function dealerBrandCounts(brands: Brand[]): Promise<Partial<Record<Brand, number>>> {
  const supabase = await createClient();
  const rpcRes = await supabase.rpc('dealer_brand_counts');
  if (!rpcRes.error && Array.isArray(rpcRes.data)) {
    const byBrand = new Map((rpcRes.data as { brand: string; products: number | string }[]).map((r) => [r.brand, Number(r.products)]));
    return Object.fromEntries(brands.map((brand) => [brand, byBrand.get(brand) ?? 0] as const));
  }
  const counts = await Promise.all(
    brands.map(async (brand) => {
      const { count } = await supabase.from('dealer_products').select('id', { count: 'exact', head: true }).eq('brand', brand);
      return [brand, count ?? 0] as const;
    }),
  );
  return Object.fromEntries(counts);
}

export async function getDealerProduct(viewer: DealerViewer, productId: string): Promise<DealerProduct | null> {
  if (!/^[0-9a-f-]{36}$/i.test(productId)) return null;
  const supabase = await createClient();
  const [{ data: row, error }, { data: variantRows, error: variantError }] = await Promise.all([
    supabase.from('dealer_products').select(columns(viewer, DETAIL_COLS)).eq('id', productId).maybeSingle(),
    supabase.from('dealer_variants').select(columns(viewer, VARIANT_COLS)).eq('product_id', productId).order('is_hero', { ascending: false }).order('variant_sku'),
  ]);
  if (error || variantError) throw new Error((error ?? variantError)!.message);
  if (!row) return null;
  const r = row as unknown as Row;
  const isPromo = r.is_promo === true;
  const rawSpecs = (r.specs as Record<string, unknown>) ?? {};
  const rawVariants = (variantRows ?? []) as unknown as VariantRow[];
  const promoState = isPromo ? dealerPromoStockState(rawVariants, viewer.promoShowCount) : null;
  const oosIds = [...new Set([...outOfStockVariantIds(rawSpecs), ...(promoState?.outOfStockVariantIds ?? [])])];
  const variants = inColourOrder({ ...rawSpecs, out_of_stock_variants: oosIds }, rawVariants);
  const [urls, extras] = await Promise.all([signDealerImages(variants.flatMap((v) => v.images)), loadDealerExtras(r.id)]);

  const product: DealerProduct = {
    id: r.id,
    sku_code: r.sku_code as string,
    name: r.name as string,
    brand: r.brand as Brand,
    sub_brand: (r.sub_brand as string | null) ?? null,
    categories: (r.categories as string[]) ?? [],
    description: (r.description as string | null) ?? null,
    specs: Object.fromEntries(
      Object.entries(rawSpecs)
        .filter(([k]) => !INTERNAL_SPEC_KEYS.has(k))
        .map(([k, v]) => [k, String(v ?? '')])
        .filter(([, v]) => v),
    ),
    manufacturer_info: (r.manufacturer_info as string | null) ?? null,
    pieces_per_set: Number(r.pieces_per_set ?? 1),
    ...(oosIds.length ? { outOfStockVariantIds: oosIds } : {}),
    ...(isPromo ? { isPromo: true } : {}),
    variants: variants.map((v) => {
      const out: DealerVariant = {
        id: v.id,
        variant_sku: v.variant_sku,
        color_name: v.color_name,
        color_hex: v.color_hex,
        is_hero: v.is_hero,
        images: v.images.map((p) => urls[p]).filter(Boolean),
        ...(isPromo ? { promoInStock: v.promo_in_stock === true } : {}),
        ...(isPromo && viewer.promoShowCount && typeof v.promo_stock_visible === 'number'
          ? { promoStockVisible: Math.max(0, Math.floor(v.promo_stock_visible)) }
          : {}),
      };
      const price = viewer.showPrices ? toPrice(v) : null;
      if (price) out.price = price;
      return out;
    }),
  };
  if (extras) product.extras = extras;
  return guardPricePayload(product, dealerPayloadAccess(viewer), 'dealer product');
}

/**
 * The primary photo of each enquiry line, for "Share with photos": the chosen colour's first, else the product's hero. Read
 * from the dealer view (no price column) and signed for this request only; null where this login has none to see.
 */
export async function dealerLinePhotos(lines: { productId: string; variantId: string | null }[]): Promise<(string | null)[]> {
  const variants = await variantsOf(await createClient(), [...new Set(lines.map((l) => l.productId))]);
  const paths = lines.map((l) => {
    const all = variants.get(l.productId);
    return all?.find((v) => v.id === l.variantId)?.images[0] ?? heroPath(all);
  });
  const urls = await signDealerImages(paths.filter((p): p is string => !!p));
  return paths.map((p) => (p ? (urls[p] ?? null) : null));
}

export type DealerBrief = { name: string; brand: Brand; thumbUrl: string | null };

/** Name, brand and one photo of each of these products, as this login sees them. No price column is selected. */
export async function dealerProductBriefs(ids: string[]): Promise<Map<string, DealerBrief>> {
  const out = new Map<string, DealerBrief>();
  const unique = [...new Set(ids)];
  if (!unique.length) return out;
  const supabase = await createClient();
  const [{ data, error }, variants] = await Promise.all([supabase.from('dealer_products').select(CARD_COLS).in('id', unique), variantsOf(supabase, unique)]);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as { id: string; name: string; brand: Brand }[];
  const urls = await signDealerThumbs(rows.map((r) => heroPath(variants.get(r.id))).filter((p): p is string => !!p));
  for (const r of rows) {
    const hero = heroPath(variants.get(r.id));
    out.set(r.id, { name: r.name, brand: r.brand, thumbUrl: hero ? (urls[hero] ?? null) : null });
  }
  assertPriceFree([...out.values()], 'dealer product briefs');
  return out;
}

/**
 * `outOfStock`: the product is now "Out of stock" (`specs.availability`), so the cart row is flagged and the enquiry cannot be sent with it.
 * `unavailable`: the product or chosen colour is no longer in this login's catalogue (same wording whether filtered or discontinued).
 */
export type DealerLineDetail = {
  brand: Brand | null;
  colourHex: string | null;
  thumbUrl: string | null;
  packQty: number | null;
  outOfStock: boolean;
  unavailable: boolean;
  /** Pure boolean flag so sold-out Promotions cart lines show "Sold out" without leaking internal stock counts. */
  isPromo?: boolean;
};

/** Pieces per carton by product id (057), for the dealer's own catalogue only. A failed read means no carton split. */
export async function dealerPackQtys(productIds: string[]): Promise<Map<string, number>> {
  if (!productIds.length) return new Map();
  const supabase = await createClient();
  const { data, error } = await supabase.from('dealer_product_extras').select('product_id, pack_qty').in('product_id', productIds);
  if (error && !['PGRST205', '42P01'].includes(error.code ?? '')) console.error('[dealer cart] carton sizes', error.message);
  return new Map(((data ?? []) as { product_id: string; pack_qty: number | null }[]).flatMap((r) => (r.pack_qty ? [[r.product_id, r.pack_qty] as const] : [])));
}

/**
 * What a cart row shows beside the saved name: brand, finish dot, photo and availability flags, in the order asked.
 * Lines whose product or chosen colour is missing from the dealer views return `{ unavailable: true }` with no product details.
 */
export async function dealerLineDetails(lines: { productId: string; variantId: string | null }[]): Promise<DealerLineDetail[]> {
  const ids = [...new Set(lines.map((l) => l.productId))];
  if (!ids.length) return [];
  const supabase = await createClient();
  const [{ data, error }, variants, packs] = await Promise.all([
    supabase.from('dealer_products').select('id, brand, is_promo, availability:specs->>availability, out_of_stock_variants:specs->out_of_stock_variants').in('id', ids),
    variantsOf(supabase, ids),
    dealerPackQtys(ids),
  ]);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as { id: string; brand: Brand; is_promo?: boolean; availability: string | null; out_of_stock_variants: unknown }[];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const found = lines.map((l) => {
    const row = byId.get(l.productId);
    const brand = row?.brand ?? null;
    const all = variants.get(l.productId);
    const variant = l.variantId ? (all?.find((v) => v.id === l.variantId) ?? null) : null;
    const unavailable = !brand || (l.variantId !== null && !variant);
    if (unavailable || !row) return { brand: null, colourHex: null, path: null as string | null, packQty: null as number | null, outOfStock: false, unavailable: true, isPromo: false };
    const specs = { availability: row.availability, out_of_stock_variants: row.out_of_stock_variants };
    const isPromo = row.is_promo === true;
    const promoOut =
      isPromo &&
      (l.variantId ? variant?.promo_in_stock !== true : !(all ?? []).some((v) => v.promo_in_stock === true));
    const outOfStock =
      promoOut ||
      (l.variantId ? isVariantOutOfStock(specs, l.variantId) : stockSummary(specs, (all ?? []).map((v) => v.id)) === 'out_of_stock');
    return { brand, colourHex: variant?.color_hex ?? null, path: variant?.images[0] ?? heroPath(all), packQty: packs.get(l.productId) ?? null, outOfStock, unavailable: false, isPromo };
  });
  const urls = await signDealerThumbs(found.map((f) => f.path).filter((p): p is string => !!p));
  return assertPriceFree(
    found.map((f): DealerLineDetail => ({
      brand: f.brand,
      colourHex: f.colourHex,
      thumbUrl: f.path ? (urls[f.path] ?? null) : null,
      packQty: f.packQty,
      outOfStock: f.outOfStock,
      unavailable: f.unavailable,
      ...(f.isPromo ? { isPromo: true } : {}),
    })),
    'dealer cart',
  );
}

/**
 * Which cart lines (by index) are no longer in this login's catalogue (product missing, or a chosen colour missing or mismatched).
 * Read from the dealer views with this login's session (no price column). Throws when the read fails so callers fail closed.
 */
export async function dealerUnavailableLines(lines: { productId: string; variantId: string | null }[]): Promise<Set<number>> {
  const out = new Set<number>();
  if (!lines.length) return out;
  const ids = [...new Set(lines.map((l) => l.productId))];
  const variantIds = [...new Set(lines.map((l) => l.variantId).filter((v): v is string => v !== null))];
  const supabase = await createClient();
  const [{ data: products, error: productError }, variantsRes] = await Promise.all([
    supabase.from('dealer_products').select('id').in('id', ids),
    variantIds.length ? supabase.from('dealer_variants').select('id, product_id').in('id', variantIds) : Promise.resolve({ data: [] as { id: string; product_id: string }[], error: null }),
  ]);
  if (productError || variantsRes.error) throw new Error((productError ?? variantsRes.error)!.message);
  const visibleProducts = new Set(((products ?? []) as { id: string }[]).map((r) => r.id));
  const visibleVariants = new Set(((variantsRes.data ?? []) as { id: string; product_id: string }[]).map((r) => `${r.product_id}:${r.id}`));
  lines.forEach((l, i) => {
    if (!visibleProducts.has(l.productId)) out.add(i);
    else if (l.variantId !== null && !visibleVariants.has(`${l.productId}:${l.variantId}`)) out.add(i);
  });
  return out;
}

/**
 * Which cart lines (by index) are out of stock right now — either the whole product is marked "Out of stock" OR the specific
 * colour variant is listed in `specs.out_of_stock_variants`. Throws on read failure so callers fail closed.
 */
export async function dealerOutOfStockLines(lines: { productId: string; variantId: string | null }[]): Promise<Set<number>> {
  const { all } = await dealerOutOfStockBreakdown(lines);
  return all;
}

/** Splits out-of-stock dealer cart lines into overall OOS vs Promotions sold-out (zero stock counts read). */
export async function dealerOutOfStockBreakdown(
  lines: { productId: string; variantId: string | null }[],
): Promise<{ all: Set<number>; promoSoldOut: Set<number> }> {
  const all = new Set<number>();
  const promoSoldOut = new Set<number>();
  if (!lines.length) return { all, promoSoldOut };
  const ids = [...new Set(lines.map((l) => l.productId))];
  const supabase = await createClient();
  const [{ data, error }, variants] = await Promise.all([
    supabase.from('dealer_products').select('id, is_promo, availability:specs->>availability, out_of_stock_variants:specs->out_of_stock_variants').in('id', ids),
    variantsOf(supabase, ids),
  ]);
  if (error) throw new Error(error.message);
  const byId = new Map(((data ?? []) as { id: string; is_promo?: boolean; availability: string | null; out_of_stock_variants: unknown }[]).map((r) => [r.id, r]));
  lines.forEach((l, i) => {
    const row = byId.get(l.productId);
    if (!row) return;
    const specs = { availability: row.availability, out_of_stock_variants: row.out_of_stock_variants };
    const vs = variants.get(l.productId) ?? [];
    const promoOut =
      row.is_promo === true &&
      (l.variantId ? vs.find((v) => v.id === l.variantId)?.promo_in_stock !== true : !vs.some((v) => v.promo_in_stock === true));
    if (promoOut) {
      all.add(i);
      promoSoldOut.add(i);
    } else if (l.variantId ? isVariantOutOfStock(specs, l.variantId) : stockSummary(specs, vs.map((v) => v.id)) === 'out_of_stock') {
      all.add(i);
    }
  });
  return { all, promoSoldOut };
}

/**
 * Which of these products are "Out of stock" right now, read from the dealer view with this login's session (no price column).
 * Throws when the read fails, so a caller that guards a write fails closed. Products this login cannot see are not in the set:
 * the database refuses those lines on its own.
 */
export async function dealerOutOfStockIds(productIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(productIds)];
  if (!ids.length) return new Set();
  const { data, error } = await (await createClient()).from('dealer_products').select('id, availability:specs->>availability').in('id', ids);
  if (error) throw new Error(error.message);
  return new Set(((data ?? []) as { id: string; availability: string | null }[]).filter((r) => isOutOfStock(r.availability)).map((r) => r.id));
}

/** A sticker SKU (colour or product) this dealer may see; null otherwise, so an unassigned brand is simply "not found". */
export async function resolveDealerSku(sku: string): Promise<{ productId: string; variantSku: string | null } | null> {
  const supabase = await createClient();
  const { data: v } = await supabase.from('dealer_variants').select('product_id, variant_sku').eq('variant_sku', sku).maybeSingle();
  if (v) return { productId: v.product_id as string, variantSku: v.variant_sku as string };
  const { data: p } = await supabase.from('dealer_products').select('id').eq('sku_code', sku).maybeSingle();
  return p ? { productId: p.id as string, variantSku: null } : null;
}

/**
 * Ids of the products closest to a term `searchDealerProducts` found nothing for. The pool is `dealer_products` with this login's
 * session (so only the firm's brands and visible products), text columns only.
 */
export async function closestDealerProductIds(profileId: string, term: string, limit = 8): Promise<string[]> {
  const t = sanitizeSearch(term);
  if (t.length < 3) return [];
  const pool = await cachedPool(`dealer:${profileId}`, async () => {
    const { data, error } = await (await createClient()).from('dealer_products').select('id, sku_code, name, brand, categories').limit(1000);
    return error ? null : ((data ?? []) as FuzzyCandidate[]);
  });
  return closestIds(t, pool, limit);
}

/** Typed lookup on the scanner. Price-free whatever the login's policy. `ids` loads the closest matches instead of searching. */
export async function searchDealerProducts(term: string, limit = 8, ids?: string[]): Promise<SearchHit[]> {
  let t = sanitizeSearch(term);
  if (t.length < 2) return [];
  const supabase = await createClient();
  const find = async (word: string) => {
    const matches = await variantMatches(supabase, word);
    const { data } = await supabase
      .from('dealer_products')
      .select('id, sku_code, name, brand, availability:specs->>availability')
      .or(searchFilter(word, matches.map((m) => m.product_id)))
      .order('updated_at', { ascending: false })
      .order('name')
      .limit(SEARCH_POOL);
    return { matches, rows: rankHits((data ?? []) as { id: string; sku_code: string; name: string; brand: Brand; availability: string | null }[], word, matches).slice(0, limit) as { id: string; sku_code: string; name: string; brand: Brand }[] };
  };
  const byId = async (wanted: string[]) => {
    const { data } = await supabase.from('dealer_products').select(CARD_COLS).in('id', wanted);
    const found = (data ?? []) as { id: string; sku_code: string; name: string; brand: Brand }[];
    return { matches: [] as Awaited<ReturnType<typeof variantMatches>>, rows: found.sort((a, b) => wanted.indexOf(a.id) - wanted.indexOf(b.id)) };
  };
  let { matches, rows } = ids ? await byId(ids) : await find(t);
  const alt = !rows.length && !ids ? alternateSearch(t) : null;
  if (alt) {
    ({ matches, rows } = await find(alt));
    t = alt;
  }
  const variants = await variantsOf(supabase, rows.map((r) => r.id));
  const urls = await signDealerThumbs(rows.map((r) => heroPath(variants.get(r.id))).filter((p): p is string => !!p));
  const upper = t.toUpperCase();
  return assertPriceFree(
    rows.map((r) => {
      const hero = heroPath(variants.get(r.id));
      return {
        id: r.id,
        sku_code: r.sku_code,
        name: r.name,
        brand: r.brand,
        thumbUrl: hero ? (urls[hero] ?? null) : null,
        matchedVariant: matches.find((m) => m.product_id === r.id && m.variant_sku.includes(upper))?.variant_sku ?? null,
      };
    }),
    'dealer search',
  );
}

/**
 * The dealer's lookbook: up to 12 products from the dealer views only, in the order asked. No price column is selected,
 * so the result is price-free by construction (and passes assertPriceFree before it leaves).
 */
export async function loadDealerLookbookProducts(rawIds: string[]): Promise<LookbookProduct[]> {
  const ids = dedupeUuids(rawIds);
  if (!ids.length) return [];
  const supabase = await createClient();
  const [{ data: rows, error }, { data: variantRows, error: variantError }] = await Promise.all([
    supabase.from('dealer_products').select('id, sku_code, name, brand, sub_brand, categories, description, specs, pieces_per_set').in('id', ids),
    supabase.from('dealer_variants').select('product_id, color_name, color_hex, images, is_hero').in('product_id', ids).order('is_hero', { ascending: false }).order('variant_sku'),
  ]);
  if (error || variantError) throw new Error((error ?? variantError)!.message);

  const variants = new Map<string, { color_name: string; color_hex: string | null; images: string[]; is_hero: boolean }[]>();
  for (const v of (variantRows ?? []) as unknown as { product_id: string; color_name: string; color_hex: string | null; images: string[]; is_hero: boolean }[]) {
    variants.set(v.product_id, [...(variants.get(v.product_id) ?? []), v]);
  }
  const hero = (id: string) => {
    const vs = variants.get(id) ?? [];
    return (vs.find((v) => v.is_hero && v.images.length) ?? vs.find((v) => v.images.length))?.images[0] ?? null;
  };
  const byId = new Map(((rows ?? []) as unknown as Record<string, unknown>[]).map((r) => [String(r.id), r]));
  const ordered = ids.map((id) => byId.get(id)).filter((r): r is Record<string, unknown> => Boolean(r));
  const urls = await signDealerImages(ordered.map((r) => hero(String(r.id))).filter((p): p is string => !!p));

  return assertPriceFree(
    ordered.map((r): LookbookProduct => {
      const id = String(r.id);
      const path = hero(id);
      const description = typeof r.description === 'string' ? r.description.trim() : '';
      return {
        id,
        sku_code: String(r.sku_code ?? ''),
        name: String(r.name ?? ''),
        brand: String(r.brand ?? 'GENERAL') as Brand,
        sub_brand: typeof r.sub_brand === 'string' && r.sub_brand ? r.sub_brand : null,
        categories: Array.isArray(r.categories) ? (r.categories as unknown[]).map((c) => String(c)).filter(Boolean) : [],
        description: description && !CURRENCY_TEXT_RE.test(description) ? description : null,
        pieces_per_set: Math.max(1, Number(r.pieces_per_set ?? 1)),
        heroUrl: path ? (urls[path] ?? null) : null,
        swatches: (variants.get(id) ?? []).map((v) => ({ name: v.color_name, hex: v.color_hex })),
        specs: sanitizeSpecs(r.specs),
      };
    }),
    'dealerLookbookProducts',
  );
}
