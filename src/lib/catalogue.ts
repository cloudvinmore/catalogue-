import 'server-only';
import { INTERNAL_SPEC_KEYS, hasDetailedSpecs, inColourOrder, isOutOfStock, isVariantOutOfStock, outOfStockVariantIds, stockSummary } from '@/lib/specs';
import { createHash } from 'node:crypto';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import { getSessionProfile } from '@/lib/auth/session';
import { getActiveCustomer } from '@/lib/customer-session';
import { getPresentMode } from '@/lib/present';
import type { PresentState } from '@/lib/present-shared';
import { isB2B, type ActiveCustomer } from '@/lib/customer-shared';
import { canAccess } from '@/lib/auth/permissions';
import { guardPricePayload, type PriceAccess } from '@/lib/price-guard';
import { logPriceAudit } from '@/lib/price-audit';
import { round2 } from '@/lib/money';
import { bannerSizes } from '@/lib/banner-sizes';
import { bannerPresets, imageTransformsOn, type ImagePreset } from '@/lib/image-presets';
import { PRODUCT_IMAGES_BUCKET, sanitizeSearch, signImagePaths, signThumbPaths } from '@/lib/products';
import { staffRefFor } from '@/lib/staff-trace';
import { signMediaPaths } from '@/lib/storage-urls';
import { SEARCH_POOL, SEARCH_RANK_LIMIT, alternateSearch, rankHits, searchFilter } from '@/lib/search-normalize';
import { cachedPool, closestIds, type FuzzyCandidate } from '@/lib/fuzzy-match';
import {
  BRAND_COOKIE,
  DEFAULT_BRAND_VIEW,
  HERO_BANNERS_KEY,
  HERO_VIDEO_BUCKET,
  MAX_HERO_SLIDES,
  PRICE_MODE_COOKIE,
  bannerBrand,
  brandsForView,
  collectStartingLetters,
  isPriceSort,
  normalizeHeroBanners,
  parseBrandView,
  parseCatalogueLetter,
  parseCatalogueSort,
  parseColourParam,
  parseStockParam,
  recencyLabel,
  type BrandView,
  type CatalogueCard,
  type ShortlistDetail,
  type ShortlistDetails,
  type CatalogueLetter,
  type CatalogueSort,
  type CategoryChip,
  type ColourOption,
  type CompareProduct,
  type DetailVariant,
  type Price,
  type PriceMode,
  type ProductDetail,
  type SearchHit,
  type SortAccess,
} from '@/lib/catalogue-shared';
import { NO_PRODUCT, OUT_OF_STOCK_SPECS, colourProductIds, listColourOptions } from '@/lib/catalogue-filters';
import type { Brand, SessionProfile } from '@/lib/types';
import { loadStaffExtras } from '@/lib/product-extras';
import { noteRpcFallback } from '@/lib/rpc-fallback';
import { HERO_BANNERS_CACHE_TAG, sharedSetting } from '@/lib/global-cache';
import { getPromoCatalogueState, getPromoInDraftCounts } from '@/lib/promo';
import { promoProductStockState, promoStockLabel, promoVariantStock, resolveBannerSlideHref } from '@/lib/promo-shared';

/*
 * Permission-aware catalogue reads (flags from profiles.permissions with the SQL ceilings applied).
 *   view_mrp + 'dealer' mode (needs view_dp) → base `products` (the only relation with dp_price) + product_variants
 *   view_mrp + 'mrp' mode                     → `products_mrp` view (no dp_price column at all) + product_variants
 *   no view_mrp (warehouse, production, …)    → products_public / product_variants_public ONLY, and the result passes
 *       assertPriceFree before leaving this module.
 * RLS mirrors this: products needs view_dp, products_mrp / product_variants need view_mrp.
 */

export type Viewer = {
  profile: SessionProfile;
  priced: boolean;
  priceMode: PriceMode | null; // null = no prices at all
  /** The customer being presented to (sales/admin only; always null for warehouse). */
  customer: ActiveCustomer | null;
  /** True when the price view cannot be switched to dealer price. */
  priceLocked: boolean;
  /** Why it is locked: the customer's segment, no view_dp, or the screen is facing a customer. */
  lockReason: 'segment' | 'no_dp' | 'present' | null;
  /**
   * Present (mirror) mode: the screen is facing a customer, locked to ONE brand pool and showing MRP or no price. Null in the
   * normal staff view. Everything that reads the catalogue takes its pool from here, never from `?brand=` or the brand cookie.
   */
  present: PresentState | null;
};

export const getViewer = cache(async (): Promise<Viewer | null> => {
  // The visit lookup starts with the session read (both are cached per request): one round trip instead of two in a row. It costs
  // nothing without a visit cookie (no database call), and its answer is used only for a person who may see prices.
  const customerRead = getActiveCustomer();
  customerRead.catch(() => undefined); // never an unhandled rejection when the answer is not used
  const profile = await getSessionProfile();
  if (!profile) return null;
  let priced = canAccess(profile, 'view_mrp');
  const present = await getPresentMode(profile.id);
  const canDp = canAccess(profile, 'view_dp'); // never true without view_mrp, never for warehouse / production (SQL ceiling)
  let priceMode: PriceMode | null = null;
  // The visit is resolved for everyone the database lets see one (RLS), priced or not: the brand lock below must hold for them too.
  const customer: ActiveCustomer | null = await customerRead;
  let priceLocked = false;
  let lockReason: Viewer['lockReason'] = null;
  if (priced) {
    const pref = (await cookies()).get(PRICE_MODE_COOKIE)?.value;
    if (customer && !isB2B(customer.segment)) {
      // Rule 2: anyone who is not a B2B customer (retail, architect) gets MRP-only COLUMNS from the server, whatever the cookie says
      // and whatever the role is (the owner too): dp_price is never selected, so there is nothing to hide.
      priceMode = 'mrp';
      priceLocked = true;
      lockReason = 'segment';
    } else if (!canDp) {
      // No view_dp: MRP only, whatever the customer or the cookie says (the toggle is not even rendered).
      priceMode = 'mrp';
      priceLocked = true;
      lockReason = 'no_dp';
    } else if (customer && isB2B(customer.segment)) {
      priceMode = pref === 'mrp' ? 'mrp' : 'dealer'; // dealers see DP + MRP unless staff chose to hide DP on screen
    } else {
      priceMode = pref === 'dealer' ? 'dealer' : 'mrp';
    }
  }
  // Present mode wins over everything above: MRP-only columns, or the price-free views, whatever the customer or cookie says.
  if (present) {
    if (present.prices === 'none') priced = false;
    priceMode = priced ? 'mrp' : null;
    priceLocked = true;
    lockReason = 'present';
  }
  return { profile, priced, priceMode, customer, priceLocked, lockReason, present };
});

/**
 * THE catalogue this request is locked to, or null when nothing is (quick reference with no customer: the person may browse any
 * brand). Present mode's signed cookie wins; otherwise the open visit's own brand (`customer_visits.brand_presented`), for every
 * customer type. `?brand=` and the remembered brand cookie have no say while this returns something.
 */
export function lockedBrandView(viewer: Viewer | null): BrandView | null {
  return viewer?.present?.brand ?? viewer?.customer?.brand ?? null;
}

/** The brands a locked screen may show, or undefined when nothing is locked or locked to Promotions. */
export function lockedBrands(viewer: Viewer | null): Brand[] | undefined {
  const view = lockedBrandView(viewer);
  if (!view || view === 'PROMO') return undefined;
  return brandsForView(view);
}

/** Brand switchers (rail, menu, Home doors) are offered only while nothing is locked. */
export function brandSwitchAllowed(viewer: Viewer): boolean {
  return lockedBrandView(viewer) === null;
}

async function brandViewFor(viewer: Viewer | null, param?: string): Promise<BrandView> {
  const locked = lockedBrandView(viewer);
  if (locked) return locked; // a visit or Present mode: never ?brand= or the cookie
  return parseBrandView(param) ?? parseBrandView((await cookies()).get(BRAND_COOKIE)?.value) ?? DEFAULT_BRAND_VIEW;
}

export async function getBrandView(param?: string): Promise<BrandView> {
  return brandViewFor(await getViewer(), param);
}

/**
 * What `/catalogue` lists for its address. One rule for the page and for "Show more" (a server action, where `getViewer` is not
 * cached: pass the viewer in), so a later batch can never come from another pool. `scope` names everything the cards depend on:
 * the person, their price access, the pool, the visit, Present mode and the filters. The grid keeps its loaded batches only
 * while it stays the same.
 */
export async function getCatalogueListing(viewer: Viewer, params: { brand?: string; q?: string; category?: string; sort?: string; letter?: string; colour?: string; stock?: string }) {
  const locked = lockedBrandView(viewer);
  const askedBrand = parseBrandView(params.brand);
  const q = params.q?.trim().slice(0, 60) || undefined;
  const category = params.category?.trim().slice(0, 60) || undefined;
  // Price orders only while this request carries a price (payloadAccess); a price-free screen asking for one gets New arrivals.
  const sort = parseCatalogueSort(params.sort, staffSortAccess(viewer));
  const letter = sort === 'name' ? parseCatalogueLetter(params.letter) : undefined;
  const colour = parseColourParam(params.colour);
  const inStock = parseStockParam(params.stock);
  // Active customer visit (NOT Present mode) may switch into Promotions without ending the visit so salespeople can quote clearance items.
  const promoAllowedDuringVisit = Boolean(locked && !viewer.present && askedBrand === 'PROMO' && (await getPromoCatalogueState()).live);
  const listView: BrandView = promoAllowedDuringVisit ? 'PROMO' : (locked ?? askedBrand ?? 'BOTH');
  const scope = createHash('sha256')
    .update(JSON.stringify(['availability', viewer.profile.id, payloadAccess(viewer), listView, locked, viewer.customer?.visitId ?? null, viewer.present !== null, q ?? '', category ?? '', sort, letter ?? '', colour?.toLowerCase() ?? '', inStock]))
    .digest('base64url')
    .slice(0, 22);
  return { listView, locked, q, category, sort, letter, colour, inStock, scope };
}

/** What the staff catalogue may order by: price orders only while a price is on this screen; Recently updated always. */
export const staffSortAccess = (viewer: Viewer): SortAccess => ({ priced: payloadAccess(viewer) !== 'none', updated: true });

/** The colours on offer in this pool and category (price-free views, the visit / Present lock applied). */
export async function getCatalogueColours(viewer: Viewer, opts: { view: BrandView; category?: string }): Promise<ColourOption[]> {
  const locked = lockedBrandView(viewer);
  const view = opts.view === 'PROMO' && (!locked || !viewer.present) ? 'PROMO' : (locked ?? opts.view);
  return listColourOptions(await createClient(), { products: 'products_public', variants: 'product_variants_public' }, view === 'PROMO' ? { promo: true, category: opts.category } : { brands: brandsForView(view), category: opts.category });
}

const CARD_COLS = 'id, sku_code, name, brand, sub_brand, is_promo, created_at, updated_at, availability:specs->>availability, out_of_stock_variants:specs->out_of_stock_variants';
const DETAIL_COLS = 'id, sku_code, name, brand, sub_brand, categories, description, specs, manufacturer_info, pieces_per_set, is_active, is_promo, promo_display_floor';

/** What this viewer's product payloads may carry right now (dealer mode only when view_dp allowed it in getViewer). */
export function payloadAccess(viewer: Viewer): PriceAccess {
  if (!viewer.priced || !viewer.priceMode) return 'none';
  return viewer.priceMode === 'dealer' ? 'dp' : 'mrp';
}

/** The relation a viewer's product rows come from: DP table only in dealer mode, MRP-only view otherwise, price-free view without view_mrp. */
function pricedSource(viewer: Viewer): 'products' | 'products_mrp' | 'products_public' {
  if (!viewer.priced || !viewer.priceMode) return 'products_public';
  return viewer.priceMode === 'dealer' ? 'products' : 'products_mrp';
}

/** Digital Marketing's "Show MRP" is the MRP figure alone: its GST rate is never selected (products_mrp returns none to it either). */
const seesTax = (viewer: Viewer) => viewer.profile.role !== 'marketing_staff';

function priceCols(mode: PriceMode) {
  return mode === 'dealer' ? 'mrp_price, dp_price' : 'mrp_price';
}

function toPrice(row: Record<string, unknown>, mode: PriceMode, delta = 0): Price {
  const price: Price = { mrp: round2(Number(row.mrp_price) + delta) };
  if (mode === 'dealer' && row.dp_price != null) price.dp = round2(Number(row.dp_price) + delta);
  return price;
}

/** Product ids whose colour SKU or colour name matches the term (price-free view, any role). */
async function variantMatches(supabase: Awaited<ReturnType<typeof createClient>>, term: string) {
  const { data } = await supabase
    .from('product_variants_public')
    .select('product_id, variant_sku')
    .or(`variant_sku.ilike.%${term}%,color_name.ilike.%${term}%`)
    .limit(60);
  return (data ?? []) as { product_id: string; variant_sku: string }[];
}

export const getCategoryChips = cache(async (askedView?: BrandView): Promise<CategoryChip[]> => {
  const viewer = await getViewer();
  const locked = lockedBrandView(viewer);
  const view = askedView === 'PROMO' && (!locked || !viewer?.present) ? 'PROMO' : (locked ?? askedView);
  const supabase = await createClient();
  const { data } =
    view === 'PROMO'
      ? await supabase.rpc('promo_catalogue_categories')
      : await supabase.rpc('catalogue_categories', view ? { p_brands: brandsForView(view) } : {});
  return ((data ?? []) as { category: string; products: number }[]).map((r) => ({ category: r.category, products: Number(r.products) }));
});

/** Distinct starting letters (price-free `products_public` names only) for the active brand/category/search scope. */
export async function getCatalogueLetters(viewer: Viewer, opts: { view: BrandView; q?: string; category?: string; colour?: string; inStock?: boolean }): Promise<CatalogueLetter[]> {
  const supabase = await createClient();
  const locked = lockedBrandView(viewer);
  const view = opts.view === 'PROMO' && (!locked || !viewer.present) ? 'PROMO' : (locked ?? opts.view);
  const isPromoView = view === 'PROMO';
  const term = sanitizeSearch(opts.q);
  if (!term) {
    const rpcRes = isPromoView
      ? await supabase.rpc('promo_catalogue_letters', {
          p_category: opts.category ?? null,
          p_colour: opts.colour ?? null,
          p_in_stock: Boolean(opts.inStock),
        })
      : await supabase.rpc('catalogue_letters', {
          p_brands: brandsForView(view),
          p_category: opts.category ?? null,
          p_colour: opts.colour ?? null,
          p_in_stock: Boolean(opts.inStock),
        });
    if (!rpcRes.error && Array.isArray(rpcRes.data)) {
      return collectStartingLetters((rpcRes.data as { letter: string }[]).map((r) => ({ name: r.letter })));
    }
    noteRpcFallback(isPromoView ? 'promo_catalogue_letters' : 'catalogue_letters', rpcRes.error);
  }
  const colourIds = opts.colour ? await colourProductIds(supabase, 'product_variants_public', opts.colour) : null;
  const run = async (word: string) => {
    const matches = word ? await variantMatches(supabase, word) : [];
    let q = supabase.from('products_public').select('name').eq('is_promo', isPromoView);
    if (!isPromoView) q = q.in('brand', brandsForView(view));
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

/** `sort` defaults to newest first (added or changed most recently), so new stock is seen; 'name' is A to Z. */
export type CatalogueQuery = {
  view: BrandView;
  /** One brand inside the view. It only narrows: a locked screen keeps its own catalogue. */
  brand?: Brand;
  /** Leave this product out ("Similar products" never lists the one on screen). */
  excludeId?: string;
  q?: string;
  category?: string;
  limit: number;
  sort?: CatalogueSort;
  /** Validated single uppercase A–Z letter (or '#' for digits/symbols), honoured for server-side prefix filtering. */
  letter?: CatalogueLetter;
  /** Only products with a colour of this name (any case). */
  colour?: string;
  /** Leave out products whose every colour is out of stock. */
  inStock?: boolean;
  /** Rows to skip: "Show more" reads only the next batch. */
  offset?: number;
  /** Count every match too. Without it `total` is only what was read up to here. */
  withTotal?: boolean;
};

export async function listCatalogue(viewer: Viewer, query: CatalogueQuery): Promise<{ cards: CatalogueCard[]; hasMore: boolean; total: number }> {
  const supabase = await createClient();
  const offset = query.offset ?? 0;
  const source = pricedSource(viewer);
  const cols = viewer.priced && viewer.priceMode ? `${CARD_COLS}, ${priceCols(viewer.priceMode)}` : CARD_COLS;
  // An open visit may switch to Promotions without ending the visit; Present mode stays strictly on its locked pool.
  const locked = lockedBrandView(viewer);
  const view = query.view === 'PROMO' && (!locked || !viewer.present) ? 'PROMO' : (locked ?? query.view);
  const isPromoView = view === 'PROMO';

  // A price order needs a price on this screen; anything else (a caller passing one for a price-free viewer) is New arrivals.
  const sort: CatalogueSort = query.sort && isPriceSort(query.sort) && payloadAccess(viewer) === 'none' ? 'newest' : (query.sort ?? 'newest');
  // Colour ids (and in-stock promo ids when filtering Available to order inside Promotions) are read once from price-free view.
  const [colourIds, inStockPromoIds] = await Promise.all([
    query.colour ? colourProductIds(supabase, 'product_variants_public', query.colour) : Promise.resolve(null),
    isPromoView && query.inStock
      ? supabase
          .from('product_variants_public')
          .select('product_id')
          .gt('promo_stock', 0)
          .limit(5000)
          .then((r) => [...new Set(((r.data ?? []) as { product_id: string }[]).map((v) => v.product_id))])
      : Promise.resolve(null),
  ]);

  const run = async (term: string) => {
    const matches = term ? await variantMatches(supabase, term) : [];
    // The rows and the count are narrowed by the same filters (strict pool separation: is_promo = true ONLY in PROMO).
    const matching = (columns: string, options?: { count: 'exact'; head: true }) => {
      let q = supabase.from(source).select(columns, options).eq('is_promo', isPromoView);
      if (!isPromoView) q = q.in('brand', brandsForView(view));
      if (source !== 'products_public') q = q.eq('is_active', true);
      // The views already hold only published rows (018); the base table also holds products still waiting on /pending.
      if (source === 'products') q = q.eq('publish_status', 'PUBLISHED');
      if (query.brand) q = q.eq('brand', query.brand);
      if (query.excludeId) q = q.neq('id', query.excludeId);
      if (query.category) q = q.contains('categories', [query.category]);
      if (query.letter) q = query.letter === '#' ? q.not('name', 'imatch', '^[a-z]') : q.ilike('name', `${query.letter}%`);
      if (colourIds) q = q.in('id', colourIds.length ? colourIds : [NO_PRODUCT]);
      if (inStockPromoIds) q = q.in('id', inStockPromoIds.length ? inStockPromoIds : [NO_PRODUCT]);
      if (query.inStock) q = q.not('specs', 'cs', OUT_OF_STOCK_SPECS);
      if (term) q = q.or(searchFilter(term, matches.map((m) => m.product_id)));
      return q;
    };
    // A search in the default order: the code and the names that match come first, then the rest, newest first as before.
    if (term && sort === 'newest') {
      const pool = await matching('id, sku_code, name, availability:specs->>availability').order('created_at', { ascending: false }).order('name').order('id').limit(SEARCH_RANK_LIMIT);
      if (pool.error) throw new Error(pool.error.message);
      const ranked = rankHits((pool.data ?? []) as unknown as { id: string; sku_code: string; name: string; availability: string | null }[], term, matches);
      const ids = ranked.slice(offset, offset + query.limit + 1).map((r) => r.id);
      const picked = ids.length ? await matching(cols).in('id', ids) : null;
      if (picked?.error) throw new Error(picked.error.message);
      const rows = ((picked?.data ?? []) as unknown as (Record<string, unknown> & { id: string })[]).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
      return { rows: rows as unknown as (Record<string, unknown> & { id: string })[], total: query.withTotal ? ranked.length : null };
    }
    let slice = matching(cols);
    if (sort === 'newest') slice = slice.order('created_at', { ascending: false });
    else if (sort === 'updated') slice = slice.order('updated_at', { ascending: false }).order('created_at', { ascending: false });
    else if (isPriceSort(sort)) slice = slice.order(viewer.priceMode === 'dealer' ? 'dp_price' : 'mrp_price', { ascending: sort === 'price-asc', nullsFirst: false });
    // A bulk import shares one timestamp: the id keeps batches stable. One row more than asked says whether there is more.
    slice = slice.order('name').order('id').range(offset, offset + query.limit);
    const [{ data, error }, counted] = await Promise.all([slice, query.withTotal ? matching('id', { count: 'exact', head: true }) : null]);
    if (error || counted?.error) throw new Error((error ?? counted!.error)!.message);
    return { rows: (data ?? []) as unknown as (Record<string, unknown> & { id: string })[], total: counted?.count ?? null };
  };
  const term = sanitizeSearch(query.q);
  let found = await run(term);
  // Nothing matches at all (not merely nothing this far down): try the other spelling once ("GN CAF ALEXA" <-> "GN-CAF-ALEXA").
  const alt = term && (found.total ?? found.rows.length) === 0 ? alternateSearch(term) : null;
  if (alt) found = await run(alt);
  const hasMore = found.rows.length > query.limit;
  const page = found.rows.slice(0, query.limit);

  // Swatches + hero photo always come from the price-free variants view (promo_stock is null for non-promo products).
  const ids = page.map((r) => r.id);
  const { data: variantRows } = ids.length
    ? await supabase
        .from('product_variants_public')
        .select('id, product_id, variant_sku, color_name, color_hex, images, is_hero, promo_stock')
        .in('product_id', ids)
        .order('is_hero', { ascending: false })
        .order('variant_sku')
    : { data: [] };
  type Colour = { id: string; product_id: string; variant_sku: string; color_name: string; color_hex: string | null; images: string[]; is_hero: boolean; promo_stock?: number | null };
  const byProduct = new Map<string, Colour[]>();
  for (const v of (variantRows ?? []) as Colour[]) {
    const list = byProduct.get(v.product_id) ?? [];
    list.push(v);
    byProduct.set(v.product_id, list);
  }
  // The colour on the tile: the one asked for by the Colour filter, else the first in the shared order that has a photo.
  const asked = query.colour?.toLowerCase();
  const heroes = new Map<string, Colour | undefined>();
  const heroPaths = new Map<string, string | null>();
  for (const r of page) {
    const rawVs = byProduct.get(r.id) ?? [];
    const promo = r.is_promo === true;
    const mergedOos = promo
      ? [...new Set([...outOfStockVariantIds({ out_of_stock_variants: r.out_of_stock_variants }), ...promoProductStockState(rawVs).outOfStockVariantIds])]
      : r.out_of_stock_variants;
    const vs = inColourOrder({ out_of_stock_variants: mergedOos }, rawVs);
    byProduct.set(r.id, vs);
    const shown = (asked && vs.find((v) => v.color_name.toLowerCase() === asked && v.images.length)) || vs.find((v) => v.images.length);
    heroes.set(r.id, shown);
    heroPaths.set(r.id, shown?.images[0] ?? null);
  }
  const urls = await signThumbPaths([...heroPaths.values()].filter((p): p is string => !!p));

  const cards: CatalogueCard[] = page.map((r) => {
    const vs = byProduct.get(r.id) ?? [];
    const promo = r.is_promo === true;
    const promoState = promo ? promoProductStockState(vs) : null;
    const rawSpecs = { availability: r.availability, out_of_stock_variants: r.out_of_stock_variants };
    const wholeOut = promo ? Boolean(promoState?.soldOut || isOutOfStock(r.availability)) : isOutOfStock(r.availability);
    const oosSet = new Set([...outOfStockVariantIds(rawSpecs), ...(promoState?.outOfStockVariantIds ?? [])]);
    const summary = promo
      ? wholeOut
        ? 'out_of_stock'
        : (promoState?.summary ?? 'in_stock')
      : stockSummary(rawSpecs, vs.map((v) => v.id));
    const hero = heroPaths.get(r.id) ?? null;
    const card: CatalogueCard = {
      id: r.id,
      sku_code: r.sku_code as string,
      name: r.name as string,
      brand: r.brand as Brand,
      sub_brand: (r.sub_brand as string | null) ?? null,
      heroUrl: hero ? urls[hero] ?? null : null,
      swatches: vs.map((v) => ({
        name: v.color_name,
        hex: v.color_hex,
        ...(wholeOut || oosSet.has(v.id.toLowerCase()) ? { outOfStock: true } : {}),
      })),
    };
    if (viewer.priced && viewer.priceMode) card.price = toPrice(r, viewer.priceMode);
    if (typeof r.availability === 'string' && r.availability) card.availability = r.availability;
    if (summary !== 'in_stock') card.stockState = summary;
    if (promo && promoState) {
      card.isPromo = true;
      card.promoStockTotal = promoState.totalStock;
    }
    // The product opens on the colour in the photo. Only said when it is not the one it would open on anyway.
    const shown = heroes.get(r.id);
    if (shown && shown !== vs[0]) card.openColour = shown.variant_sku;
    const recency = recencyLabel(r.created_at as string, r.updated_at as string);
    if (recency) card.recency = recency;
    // Everyone but the owner: Home's new arrivals, the grid and "Show more" all come through here.
    const ref = staffRefFor(viewer.profile, r.id);
    if (ref) card.ref = ref;
    return card;
  });

  return { cards: guardPricePayload(cards, payloadAccess(viewer), 'catalogue'), hasMore, total: found.total ?? offset + page.length };
}

/**
 * Home-shelf read: excludes both `specs.availability = 'Out of stock'` (in SQL via `inStock: true`) and products where every
 * active colour variant is marked out of stock (`stockState === 'out_of_stock'`). Partial-OOS products stay included (hero already
 * prefers an in-stock colour). Over-fetches and loops so the shelf fills cleanly to `limit` without empty slots.
 */
export async function listCatalogueInStock(viewer: Viewer, opts: Pick<CatalogueQuery, 'view' | 'brand' | 'category' | 'excludeId' | 'sort' | 'limit'>): Promise<CatalogueCard[]> {
  const picked: CatalogueCard[] = [];
  const batchSize = Math.max(opts.limit + 4, 16);
  let offset = 0;
  for (let round = 0; round < 5 && picked.length < opts.limit; round++) {
    const { cards, hasMore } = await listCatalogue(viewer, { ...opts, inStock: true, limit: batchSize, offset });
    for (const c of cards) {
      if (c.stockState !== 'out_of_stock' && !isOutOfStock(c.availability)) picked.push(c);
      if (picked.length >= opts.limit) break;
    }
    if (!hasMore) break;
    offset += batchSize;
  }
  return picked;
}

/**
 * Side-by-side comparison payload for 1..3 products. Uses the exact same permission-aware relation projection as
 * `listCatalogue` and passes output through `guardPricePayload` (ZERO price keys for Warehouse / Production / Graphics;
 * MRP-only when `viewer.priceMode === 'mrp'`).
 */
export async function getCompareProducts(viewer: Viewer, rawIds: string[]): Promise<CompareProduct[]> {
  const ids = [...new Set(rawIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id)))].slice(0, 3);
  if (ids.length === 0) return [];

  const supabase = await createClient();
  const source = pricedSource(viewer);
  const priced = viewer.priced && viewer.priceMode;
  const cols = priced
    ? `id, sku_code, name, brand, sub_brand, categories, specs, description, manufacturer_info, pieces_per_set, ${seesTax(viewer) ? 'gst_rate, ' : ''}${priceCols(viewer.priceMode!)}`
    : 'id, sku_code, name, brand, sub_brand, categories, specs, description, manufacturer_info, pieces_per_set';

  let q = supabase.from(source).select(cols).in('id', ids);
  const locked = lockedBrands(viewer);
  if (locked) q = q.in('brand', locked);
  if (source !== 'products_public') q = q.eq('is_active', true);
  if (source === 'products') q = q.eq('publish_status', 'PUBLISHED');

  const [{ data: productRows }, { data: variantRows }] = await Promise.all([
    q,
    supabase
      .from('product_variants_public')
      .select('id, product_id, variant_sku, color_name, color_hex, images, is_hero')
      .in('product_id', ids)
      .order('is_hero', { ascending: false })
      .order('variant_sku'),
  ]);

  const byId = new Map(((productRows ?? []) as unknown as (Record<string, unknown> & { id: string })[]).map((r) => [r.id, r]));
  type Colour = { id: string; product_id: string; variant_sku: string; color_name: string; color_hex: string | null; images: string[]; is_hero: boolean };
  const variantsByProduct = new Map<string, Colour[]>();
  for (const v of (variantRows ?? []) as Colour[]) {
    const list = variantsByProduct.get(v.product_id) ?? [];
    list.push(v);
    variantsByProduct.set(v.product_id, list);
  }
  const heroPath = (id: string) => {
    const vs = variantsByProduct.get(id) ?? [];
    return (vs.find((v) => v.is_hero && v.images.length) ?? vs.find((v) => v.images.length))?.images[0] ?? null;
  };
  const orderedRows = ids.map((id) => byId.get(id)).filter((r): r is Record<string, unknown> & { id: string } => Boolean(r));
  const urls = await signImagePaths(orderedRows.map((r) => heroPath(r.id)).filter((p): p is string => Boolean(p)));

  const items: CompareProduct[] = orderedRows.map((r) => {
    const hero = heroPath(r.id);
    const item: CompareProduct = {
      id: r.id,
      sku_code: r.sku_code as string,
      name: r.name as string,
      brand: r.brand as Brand,
      sub_brand: (r.sub_brand as string | null) ?? null,
      categories: (r.categories as string[]) ?? [],
      pieces_per_set: Number(r.pieces_per_set ?? 1),
      heroUrl: hero ? (urls[hero] ?? null) : null,
      swatches: inColourOrder(r.specs as Record<string, unknown> | null, variantsByProduct.get(r.id) ?? []).map((v) => ({ name: v.color_name, hex: v.color_hex })),
      specs: Object.fromEntries(
        Object.entries((r.specs as Record<string, unknown>) ?? {})
          .filter(([k]) => !INTERNAL_SPEC_KEYS.has(k))
          .map(([k, v]) => [k, String(v ?? '')])
          .filter(([, v]) => v),
      ),
      // the texts themselves stay here: the compare screen only needs to know whether there are real details (QA P1-11)
      detailed: hasDetailedSpecs(r.specs as Record<string, unknown> | null, r.description, r.manufacturer_info),
    };
    if (priced && viewer.priceMode) {
      item.price = toPrice(r, viewer.priceMode);
      if (seesTax(viewer) && r.gst_rate != null) item.gst_rate = Number(r.gst_rate);
    }
    return item;
  });

  return guardPricePayload(items, payloadAccess(viewer), 'catalogue');
}

/**
 * Colours, stock and this viewer's own price for the pieces on an open shortlist. Same sources as a product page: the B2B view reads
 * dealer prices, the B2C view the MRP alone, everyone else no price key at all. A product outside the open visit's catalogue is left out.
 */
export async function getShortlistDetails(viewer: Viewer, ids: string[]): Promise<ShortlistDetails> {
  const supabase = await createClient();
  const priced = viewer.priced && viewer.priceMode;
  const source = pricedSource(viewer);
  const cols = 'id, is_promo, availability:specs->>availability, out_of_stock_variants:specs->out_of_stock_variants';
  let q = supabase.from(source).select(priced ? `${cols}, ${priceCols(viewer.priceMode!)}` : cols).in('id', ids);
  const lockedView = lockedBrandView(viewer);
  if (lockedView === 'PROMO') {
    q = q.eq('is_promo', true);
  } else if (lockedView) {
    if (viewer.present) q = q.eq('is_promo', false).in('brand', brandsForView(lockedView));
    else q = q.or(`is_promo.eq.true,brand.in.(${brandsForView(lockedView).join(',')})`);
  }
  if (source !== 'products_public') q = q.eq('is_active', true);
  if (source === 'products') q = q.eq('publish_status', 'PUBLISHED');
  const colourCols = 'id, product_id, color_name, color_hex, images, promo_stock';
  const colours = priced
    ? supabase.from('product_variants').select(`${colourCols}, price_delta`).in('product_id', ids).eq('is_active', true)
    : supabase.from('product_variants_public').select(colourCols).in('product_id', ids);
  const dealer = viewer.priceMode === 'dealer' && Boolean(priced);
  const [{ data: productRows }, { data: colourRows }, sizes] = await Promise.all([
    q,
    colours.order('is_hero', { ascending: false }).order('variant_sku'),
    dealer ? supabase.from('product_extras_public').select('product_id, moq_qty, pack_qty').in('product_id', ids) : { data: [] },
  ]);
  const rows = (productRows ?? []) as unknown as (Record<string, unknown> & { id: string })[];
  const all = (colourRows ?? []) as unknown as { id: string; product_id: string; color_name: string; color_hex: string | null; images: string[] | null; price_delta?: number; promo_stock?: number | null }[];
  const start = new Map(((sizes.data ?? []) as { product_id: string; moq_qty: number | null; pack_qty: number | null }[]).map((r) => [r.product_id, r.moq_qty || r.pack_qty || 1]));
  const urls = await signThumbPaths(all.map((v) => v.images?.[0]).filter((p): p is string => Boolean(p)));
  const items = rows.map((r) => {
    const promo = r.is_promo === true;
    return {
      id: r.id,
      startQty: promo ? 1 : (start.get(r.id) ?? 1),
      colours: all
        .filter((v) => v.product_id === r.id)
        .map((v) => {
          const pStock = promo ? promoVariantStock(v.promo_stock) : undefined;
          const colour: ShortlistDetail['colours'][number] = {
            id: v.id,
            name: v.color_name,
            hex: v.color_hex,
            image: v.images?.[0] ? (urls[v.images[0]] ?? null) : null,
            unavailable:
              (promo && (pStock ?? 0) <= 0) ||
              isVariantOutOfStock({ availability: r.availability, out_of_stock_variants: r.out_of_stock_variants }, v.id),
            ...(promo ? { promoStock: pStock } : {}),
          };
          if (priced) {
            const price = toPrice(r, viewer.priceMode!, Number(v.price_delta ?? 0));
            colour.price = price.dp ?? price.mrp;
          }
          return colour;
        }),
    };
  });
  return guardPricePayload<ShortlistDetails>({ basis: !priced ? null : dealer ? 'B2B' : 'MRP', items }, payloadAccess(viewer), 'shortlist');
}

/** Resolve a sticker/URL SKU (product SKU or colour SKU) to a product id the viewer may see. */
export async function resolveSku(viewer: Viewer, sku: string): Promise<{ productId: string; variantSku: string | null } | null> {
  const supabase = await createClient();
  const isAdmin = viewer.profile.role === 'super_admin' && !viewer.present;
  // Admin may open hidden products through the base tables; everyone else uses the public views.
  const variantSource = isAdmin ? 'product_variants' : 'product_variants_public';
  const productSource = isAdmin ? 'products' : 'products_public';

  const { data: v } = await supabase.from(variantSource).select('product_id, variant_sku').eq('variant_sku', sku).maybeSingle();
  if (v) return { productId: v.product_id, variantSku: v.variant_sku };
  let find = supabase.from(productSource).select('id').eq('sku_code', sku);
  if (productSource === 'products') find = find.eq('publish_status', 'PUBLISHED');
  const { data: p } = await find.maybeSingle();
  return p ? { productId: p.id, variantSku: null } : null;
}

export async function getProductDetail(viewer: Viewer, productId: string): Promise<ProductDetail | null> {
  const supabase = await createClient();
  const priced = viewer.priced && viewer.priceMode;
  // Facing a customer, the owner sees what a customer may see: no hidden products or colours.
  const isAdmin = viewer.profile.role === 'super_admin' && !viewer.present;

  let productQuery = priced
    ? supabase.from(pricedSource(viewer)).select(`${DETAIL_COLS}, ${seesTax(viewer) ? 'gst_rate, ' : ''}${priceCols(viewer.priceMode!)}`).eq('id', productId)
    : supabase.from('products_public').select(DETAIL_COLS).eq('id', productId);
  // A product still waiting for photos or a price is not a catalogue page for anyone, the owner included.
  if (priced && pricedSource(viewer) === 'products') productQuery = productQuery.eq('publish_status', 'PUBLISHED');
  // An open visit allows its own brand pool PLUS live Promotions items; Present mode stays strictly on its locked pool.
  const lockedView = lockedBrandView(viewer);
  if (lockedView === 'PROMO') {
    productQuery = productQuery.eq('is_promo', true);
  } else if (lockedView) {
    if (viewer.present) {
      productQuery = productQuery.eq('is_promo', false).in('brand', brandsForView(lockedView));
    } else {
      productQuery = productQuery.or(`is_promo.eq.true,brand.in.(${brandsForView(lockedView).join(',')})`);
    }
  }
  const variantQuery = priced
    ? supabase.from('product_variants').select('id, variant_sku, color_name, color_hex, is_hero, images, is_active, price_delta, promo_stock').eq('product_id', productId)
    : supabase.from('product_variants_public').select('id, variant_sku, color_name, color_hex, is_hero, images, is_active, promo_stock').eq('product_id', productId);

  const [{ data: row }, { data: variantRows }] = await Promise.all([
    (isAdmin ? productQuery : productQuery.eq('is_active', true)).maybeSingle(),
    variantQuery.order('is_hero', { ascending: false }).order('variant_sku'),
  ]);
  if (!row) return null;
  const r = row as unknown as Record<string, unknown>;
  const isPromo = r.is_promo === true;

  const rawVariants = ((variantRows ?? []) as unknown as (Record<string, unknown> & { id: string; variant_sku: string; is_hero: boolean; images: string[]; is_active: boolean; promo_stock?: number | null })[]).filter(
    (v) => v.is_active || isAdmin,
  );
  const rawSpecs = (r.specs as Record<string, unknown>) ?? {};
  const promoState = isPromo ? promoProductStockState(rawVariants) : null;
  const oosIds = [...new Set([...outOfStockVariantIds(rawSpecs), ...(promoState?.outOfStockVariantIds ?? [])])];
  const variants = inColourOrder({ ...rawSpecs, out_of_stock_variants: oosIds }, rawVariants);
  const [urls, extras, inDraftMap] = await Promise.all([
    signImagePaths(variants.flatMap((v) => v.images)),
    loadStaffExtras(r.id as string),
    isPromo && !viewer.present ? getPromoInDraftCounts(r.id as string) : Promise.resolve(new Map<string, number>()),
  ]);

  const detail: ProductDetail = {
    id: r.id as string,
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
    is_active: Boolean(r.is_active),
    ...(oosIds.length ? { outOfStockVariantIds: oosIds } : {}),
    ...(isPromo ? { isPromo: true, promoDisplayFloor: r.promo_display_floor !== false } : {}),
    variants: variants.map((v) => {
      const heldInDrafts = isPromo && !viewer.present ? (inDraftMap.get(v.id as string) ?? 0) : 0;
      const out: DetailVariant = {
        id: v.id as string,
        variant_sku: v.variant_sku as string,
        color_name: v.color_name as string,
        color_hex: (v.color_hex as string | null) ?? null,
        is_hero: Boolean(v.is_hero),
        images: v.images.map((p) => urls[p]).filter(Boolean),
        ...(isPromo ? { promoStock: promoVariantStock(v.promo_stock) } : {}),
        ...(heldInDrafts > 0 ? { inDraftQty: heldInDrafts } : {}),
      };
      if (priced) out.price = toPrice(r, viewer.priceMode!, Number(v.price_delta ?? 0));
      return out;
    }),
  };
  if (priced && seesTax(viewer)) detail.gst_rate = Number(r.gst_rate);
  const ref = staffRefFor(viewer.profile, detail.id);
  if (ref) detail.ref = ref;
  if (extras) detail.extras = extras;
  if (payloadAccess(viewer) === 'dp') {
    await logPriceAudit(viewer.profile, 'VIEW_DP_PRODUCT', { customer: viewer.customer, product: { id: detail.id, sku: detail.sku_code } });
  }
  return guardPricePayload(detail, payloadAccess(viewer), 'product');
}

type HitRow = { id: string; sku_code: string; name: string; brand: Brand };

/**
 * Ids of the products closest to a term `searchProducts` found nothing for. The pool is the price-free view, read with this
 * person's session and cut to `brands` (the visit's or Present mode's lock). Pass the ids back as `searchProducts(…, { ids })`.
 */
export async function closestProductIds(userId: string, term: string, limit: number, brands: Brand[] | null): Promise<string[]> {
  const t = sanitizeSearch(term);
  if (t.length < 3) return [];
  const pool = await cachedPool(`staff:${userId}:${brands ? brands.join(',') : 'all'}`, async () => {
    let q = (await createClient()).from('products_public').select('id, sku_code, name, brand, categories');
    if (brands) q = q.in('brand', brands);
    const { data, error } = await q.limit(1000);
    return error ? null : ((data ?? []) as FuzzyCandidate[]);
  });
  return closestIds(t, pool, limit);
}

/**
 * Top-bar suggestions and the claim picker. Price-free for every role. Every word must match (name, SKU, colour SKU, colour
 * name, category, tag); when nothing does, a typo-tolerant pass runs (search_products_fuzzy: "Stanly" finds Stanley).
 * `colours: true` adds each hit's active colours (SKU, name, swatch, photo) so the claim form can pick one without a sticker.
 */
export async function searchProducts(
  term: string,
  limit = 8,
  opts: { colours?: boolean; /** Only these brands (Present mode's locked pool). */ brands?: Brand[]; /** Skip matching and load these (from `closestProductIds`), in this order. */ ids?: string[]; /** The unified search: adds availability, and the price this viewer sees right now. */ facts?: Viewer } = {},
): Promise<SearchHit[]> {
  let t = sanitizeSearch(term);
  if (t.length < 2) return [];
  const supabase = await createClient();
  const find = async (word: string) => {
    const found = await variantMatches(supabase, word);
    let q = supabase
      .from('products_public')
      .select('id, sku_code, name, brand, availability:specs->>availability')
      .or(searchFilter(word, found.map((m) => m.product_id)));
    if (opts.brands) q = q.in('brand', opts.brands);
    const { data } = await q
      // A wide pool, newest first, ranked here: only `limit` suggestions come back, and the ones people mean must be among them.
      .order('updated_at', { ascending: false })
      .order('name')
      .limit(SEARCH_POOL);
    return { matches: found, rows: rankHits((data ?? []) as (HitRow & { availability: string | null })[], word, found).slice(0, limit) };
  };
  const byId = async (ids: string[]) => {
    let q = supabase.from('products_public').select('id, sku_code, name, brand').in('id', ids);
    if (opts.brands) q = q.in('brand', opts.brands);
    const { data } = await q;
    return { matches: [] as Awaited<ReturnType<typeof variantMatches>>, rows: ((data ?? []) as HitRow[]).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)) };
  };
  let { matches, rows } = opts.ids ? await byId(opts.ids) : await find(t);
  const alt = !rows.length && !opts.ids ? alternateSearch(t) : null;
  if (alt) {
    const second = await find(alt);
    if (second.rows.length) {
      matches = second.matches;
      rows = second.rows;
      t = alt;
    }
  }
  if (!rows.length && !opts.ids && t.length >= 3) {
    // The function has no brand argument: with a locked pool ask for its maximum (20) and keep only the pool's own.
    const { data: fuzzy } = await supabase.rpc('search_products_fuzzy', { p_term: t, p_limit: opts.brands ? 20 : limit });
    rows = ((fuzzy ?? []) as HitRow[])
      .filter((r) => !opts.brands || opts.brands.includes(r.brand))
      .slice(0, limit)
      .map(({ id, sku_code, name, brand }) => ({ id, sku_code, name, brand }));
  }
  if (!rows.length) return [];

  const found = rows.map((r) => r.id);
  const viewer = opts.facts;
  const factCols = 'id, is_promo, availability:specs->>availability, out_of_stock_variants:specs->out_of_stock_variants';
  const [{ data: vs }, facts] = await Promise.all([
    supabase
      .from('product_variants_public')
      .select('id, product_id, variant_sku, color_name, color_hex, images, is_hero, promo_stock')
      .in('product_id', found)
      .order('is_hero', { ascending: false })
      .order('variant_sku'),
    viewer
      ? supabase
          .from(pricedSource(viewer))
          .select(viewer.priced && viewer.priceMode ? `${factCols}, ${priceCols(viewer.priceMode)}` : factCols)
          .in('id', found)
      : null,
  ]);
  const factById = new Map(((facts?.data ?? []) as unknown as (Record<string, unknown> & { id: string })[]).map((f) => [f.id, f]));
  const variants = (vs ?? []) as { id: string; product_id: string; variant_sku: string; color_name: string; color_hex: string | null; images: string[]; promo_stock?: number | null }[];
  const thumbPath = new Map<string, string>();
  for (const v of variants) if (!thumbPath.has(v.product_id) && v.images[0]) thumbPath.set(v.product_id, v.images[0]);
  const urls = await signThumbPaths([...thumbPath.values(), ...(opts.colours ? variants.map((v) => v.images[0]).filter(Boolean) : [])]);
  const upper = t.toUpperCase();

  return guardPricePayload(
    rows.map((r) => {
      const hit: SearchHit = {
        id: r.id,
        sku_code: r.sku_code,
        name: r.name,
        brand: r.brand,
        thumbUrl: thumbPath.has(r.id) ? urls[thumbPath.get(r.id)!] ?? null : null,
        matchedVariant: matches.find((m) => m.product_id === r.id && m.variant_sku.includes(upper))?.variant_sku ?? null,
      };
      const fact = viewer ? factById.get(r.id) : undefined;
      if (viewer && fact) {
        const pVariants = variants.filter((v) => v.product_id === r.id);
        if (fact.is_promo === true) {
          hit.isPromo = true;
          const ps = promoProductStockState(pVariants);
          hit.stock = promoStockLabel(ps.totalStock);
        } else {
          const out = stockSummary(fact, pVariants.map((v) => v.id)) === 'out_of_stock';
          const stock = out ? 'Unavailable' : typeof fact.availability === 'string' ? fact.availability : '';
          if (stock) hit.stock = stock;
        }
        if (viewer.priced && viewer.priceMode) hit.price = toPrice(fact, viewer.priceMode);
      }
      if (opts.colours) {
        hit.colours = variants
          .filter((v) => v.product_id === r.id)
          .map((v) => ({ variant_sku: v.variant_sku, color_name: v.color_name, color_hex: v.color_hex, thumbUrl: v.images[0] ? urls[v.images[0]] ?? null : null }));
      }
      return hit;
    }),
    viewer ? payloadAccess(viewer) : 'none',
    'search',
  );
}

/** `url` is the image, or the video for a video slide (then `posterUrl` is its still frame, or null if the poster went missing). */
export type HeroSlide = {
  url: string;
  kind: 'image' | 'video';
  posterUrl: string | null;
  /** Smaller copies of the picture (or poster) for a phone and from 768px. Absent = the original (image-presets.ts). */
  phoneUrl?: string;
  wideUrl?: string;
  w: number;
  h: number;
  fx: number;
  fy: number;
  brand?: BrandView;
  /** Where a tap goes, when this slide has a page of its own that this person may open. Decided on the server; else the catalogue. */
  link?: { href: string; label: string };
};

/** Signed URLs for stored slides: images and posters and videos through the shared link cache (12 h links, see signed-url-cache.ts). */
export async function signHeroSlides<T extends { path: string; kind?: 'image' | 'video'; posterPath?: string }>(stored: T[]): Promise<(T & { url: string; posterUrl: string | null })[]> {
  const videos = stored.filter((s) => s.kind === 'video');
  const [imageUrls, videoUrls] = await Promise.all([
    signImagePaths(stored.flatMap((s) => (s.kind === 'video' ? (s.posterPath ? [s.posterPath] : []) : [s.path]))),
    signMediaPaths(HERO_VIDEO_BUCKET, videos.map((s) => s.path)),
  ]);
  return stored.flatMap((s) => {
    const url = s.kind === 'video' ? videoUrls[s.path] : imageUrls[s.path];
    if (!url) return [];
    return [{ ...s, url, posterUrl: s.kind === 'video' && s.posterPath ? (imageUrls[s.posterPath] ?? null) : null }];
  });
}

/**
 * The product pages these slides link to, by product code: live products only, and only of the brands this screen is locked to
 * (the attended customer's catalogue, Present mode), so a banner never leads out of the lock. Price-free view, names only.
 */
async function heroProductLinks(stored: { productSku?: string }[]): Promise<Map<string, { href: string; label: string }>> {
  const skus = [...new Set(stored.flatMap((s) => (s.productSku ? [s.productSku] : [])))];
  if (!skus.length) return new Map();
  const viewer = await getViewer();
  if (!viewer || !canAccess(viewer.profile, 'view_catalogue')) return new Map();
  let q = (await createClient()).from('products_public').select('sku_code, name').in('sku_code', skus);
  const brands = lockedBrands(viewer);
  if (brands) q = q.in('brand', brands);
  const { data } = await q;
  return new Map(((data ?? []) as { sku_code: string; name: string }[]).map((p) => [p.sku_code, { href: `/p/${encodeURIComponent(p.sku_code)}`, label: `View ${p.name}` }]));
}

/** One read per render, shared across requests for 5 min outside the render store (invalidated via HERO_BANNERS_CACHE_TAG). */
const readHeroSetting = cache(async (): Promise<unknown> => {
  const supabase = await createClient();
  return sharedSetting(HERO_BANNERS_KEY, HERO_BANNERS_CACHE_TAG, () => supabase.from('app_settings').select('value').eq('key', HERO_BANNERS_KEY).maybeSingle());
});

/**
 * Home hero slides for a catalogue view (uploaded by the owner or catalogue editors in `/admin/products/banners`, as signed URLs,
 * with their size and focal point). Only that pool's own banners: All brands without banners of its own takes turns between
 * the VESLA and Wonderwud ones. Nothing uploaded = no slides, and the hero draws a typographic panel for the brand. A stock
 * photo never stands in for a brand.
 */
export async function getHeroBannerSlides(view: BrandView): Promise<{ slides: HeroSlide[]; delayMs: number }> {
  const [normalized, promoState, viewer] = await Promise.all([
    readHeroSetting().then(normalizeHeroBanners),
    getPromoCatalogueState(),
    getViewer(),
  ]);
  let stored = normalized[view];
  if (view === 'BOTH' && !stored.length) {
    const { WESTLA: a, WONDERWOOD: b } = normalized;
    stored = Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]]).flat().filter(Boolean).slice(0, MAX_HERO_SLIDES);
  }
  const [signed, links, sizes] = await Promise.all([signHeroSlides(stored), heroProductLinks(stored), bannerSizes(stored, signBannerPaths)]);
  const sizeOf = new Map(stored.map((s, i) => [s.path, sizes[i]]));
  const promoOpen = promoState.live && promoState.count > 0 && (!viewer?.present || viewer.present.brand === 'PROMO');
  const slides = signed.map(({ path, url, kind, posterUrl, w, h, fx, fy, productSku, linkTarget }): HeroSlide => {
    const productLink = productSku ? links.get(productSku) : undefined;
    const slideView = bannerBrand(path);
    const link =
      productLink ??
      resolveBannerSlideHref({
        audience: 'staff',
        slideView,
        linkTarget,
        promoOpen,
        promoTitle: promoState.settings.title,
      });
    return { url, kind: kind ?? 'image', posterUrl, w, h, fx, fy, brand: slideView, ...sizeOf.get(path), ...(link ? { link } : {}) };
  });
  return { slides, delayMs: normalized.delayMs };
}

/** Smaller copies of banner pictures, for paths this request may already sign. Off = the ordinary links. */
const signBannerPaths = (paths: string[], preset: ImagePreset) => signMediaPaths(PRODUCT_IMAGES_BUCKET, paths, { preset });

/** `url` is for a phone's tile, `wideUrl` for the larger one from 768px. The same link while the image switch is off. */
export type BrandArt = { url: string; wideUrl: string; fx: number; fy: number };

/**
 * One picture per regular brand (VESLA, Wonderwud, General) for the catalogue's 3-brand strip: its first Home banner
 * (a video's poster), through the same cached links as Home. Nothing while a visit or Present mode locks the catalogue.
 */
export async function getBrandStripArt(viewer: Viewer): Promise<Partial<Record<Brand, BrandArt>>> {
  if (lockedBrandView(viewer)) return {};
  const banners = normalizeHeroBanners(await readHeroSetting());
  const keys: Brand[] = brandsForView('BOTH');
  const picks = keys.flatMap((brand) => {
    const slide = banners[brand].find((s) => s.kind !== 'video' || s.posterPath);
    if (!slide) return [];
    return [{ brand, path: slide.kind === 'video' ? (slide.posterPath as string) : slide.path, resize: bannerPresets(slide).includes('banner-phone'), fx: slide.fx, fy: slide.fy }];
  });
  const paths = picks.map((p) => p.path);
  // Off: one link for both sizes. Signing the same file twice at once could give two links, and so two downloads.
  const [urls, wide] = imageTransformsOn()
    ? await Promise.all([
        signThumbPaths(paths),
        Promise.all([signBannerPaths(picks.filter((p) => p.resize).map((p) => p.path), 'banner-phone'), signImagePaths(picks.filter((p) => !p.resize).map((p) => p.path))]).then(([a, b]) => ({ ...b, ...a })),
      ])
    : await signImagePaths(paths).then((same) => [same, same]);
  return Object.fromEntries(picks.flatMap((p) => (urls[p.path] ? [[p.brand, { url: urls[p.path], wideUrl: wide[p.path] ?? urls[p.path], fx: p.fx, fy: p.fy }]] : [])));
}
