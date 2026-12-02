import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import { getSessionProfile } from '@/lib/auth/session';
import { getActiveCustomer, getPresenting } from '@/lib/customer-session';
import { isB2B, isMrpOnlySegment, type ActiveCustomer } from '@/lib/customer-shared';
import { canAccess } from '@/lib/auth/permissions';
import { assertPriceFree, guardPricePayload, type PriceAccess } from '@/lib/price-guard';
import { round2 } from '@/lib/money';
import { sanitizeSearch, signImagePaths } from '@/lib/products';
import {
  BRAND_COOKIE,
  DEFAULT_BRAND_VIEW,
  DEFAULT_PUBLIC_SLIDES,
  HERO_BANNERS_KEY,
  PRICE_MODE_COOKIE,
  brandsForView,
  normalizeHeroBanners,
  parseBrandView,
  type BrandView,
  type CatalogueCard,
  type CategoryChip,
  type DetailVariant,
  type Price,
  type PriceMode,
  type ProductDetail,
  type SearchHit,
} from '@/lib/catalogue-shared';
import type { Brand, SessionProfile } from '@/lib/types';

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
  /** Why it is locked: the customer's segment, no view_dp, or customer view with nobody selected. */
  lockReason: 'segment' | 'no_dp' | 'presenting' | null;
  /** Customer view: the customer is holding the tablet. MRP columns only, no staff chrome. */
  presenting: boolean;
};

export const getViewer = cache(async (): Promise<Viewer | null> => {
  const profile = await getSessionProfile();
  if (!profile) return null;
  const priced = canAccess(profile, 'view_mrp');
  const canDp = canAccess(profile, 'view_dp'); // never true without view_mrp, never for warehouse / production (SQL ceiling)
  let priceMode: PriceMode | null = null;
  let customer: ActiveCustomer | null = null;
  let priceLocked = false;
  let lockReason: Viewer['lockReason'] = null;
  const presenting = await getPresenting(profile.id);
  if (priced) {
    customer = await getActiveCustomer();
    const pref = (await cookies()).get(PRICE_MODE_COOKIE)?.value;
    if (presenting) {
      // Even for a dealer: whoever holds the tablet gets MRP-only COLUMNS (dp_price is never selected).
      priceMode = 'mrp';
      priceLocked = true;
      lockReason = customer ? 'segment' : 'presenting';
    } else if (customer && isMrpOnlySegment(customer.segment)) {
      // Rule 2: retail buyers and architects get MRP-only COLUMNS from the server (dp_price is never selected), not a hidden DP.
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
  return { profile, priced, priceMode, customer, priceLocked, lockReason, presenting };
});

/** The VESLA / Wonderwud split is a dealer choice: retail buyers and architects always see everything. */
export function brandSplitAllowed(viewer: Viewer): boolean {
  return !viewer.customer || isB2B(viewer.customer.segment);
}

export async function getBrandView(param?: string): Promise<BrandView> {
  const viewer = await getViewer();
  // Ignores ?brand= and the remembered cookie while a retail or architect visit is active.
  if (viewer?.customer && isMrpOnlySegment(viewer.customer.segment)) return 'BOTH';
  return parseBrandView(param) ?? parseBrandView((await cookies()).get(BRAND_COOKIE)?.value) ?? DEFAULT_BRAND_VIEW;
}

const CARD_COLS = 'id, sku_code, name, brand, sub_brand';
const DETAIL_COLS = 'id, sku_code, name, brand, sub_brand, categories, description, specs, manufacturer_info, pieces_per_set, is_active';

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

/** PostgREST filter: every word must appear in search_text, OR the product has a matching colour. */
function searchFilter(term: string, variantProductIds: string[]) {
  const words = term.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
  const all = words.map((w) => `search_text.ilike.%${w}%`).join(',');
  const textClause = words.length > 1 ? `and(${all})` : all;
  return variantProductIds.length ? `${textClause},id.in.(${[...new Set(variantProductIds)].join(',')})` : textClause;
}

export const getCategoryChips = cache(async (view?: BrandView): Promise<CategoryChip[]> => {
  const supabase = await createClient();
  const { data } = await supabase.rpc('catalogue_categories', view ? { p_brands: brandsForView(view) } : {});
  return ((data ?? []) as { category: string; products: number }[]).map((r) => ({ category: r.category, products: Number(r.products) }));
});

export type CatalogueQuery = { view: BrandView; q?: string; category?: string; limit: number };

export async function listCatalogue(viewer: Viewer, query: CatalogueQuery): Promise<{ cards: CatalogueCard[]; hasMore: boolean }> {
  const supabase = await createClient();
  const term = sanitizeSearch(query.q);
  const matches = term ? await variantMatches(supabase, term) : [];

  const source = pricedSource(viewer);
  const cols = viewer.priced && viewer.priceMode ? `${CARD_COLS}, ${priceCols(viewer.priceMode)}` : CARD_COLS;

  let q = supabase.from(source).select(cols).in('brand', brandsForView(query.view)).order('name').limit(query.limit + 1);
  if (source !== 'products_public') q = q.eq('is_active', true);
  if (query.category) q = q.contains('categories', [query.category]);
  if (term) q = q.or(searchFilter(term, matches.map((m) => m.product_id)));

  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as (Record<string, unknown> & { id: string })[];
  const hasMore = rows.length > query.limit;
  const page = rows.slice(0, query.limit);

  // Swatches + hero photo always come from the price-free variants view.
  const ids = page.map((r) => r.id);
  const { data: variantRows } = ids.length
    ? await supabase.from('product_variants_public').select('product_id, color_name, color_hex, images, is_hero').in('product_id', ids).order('is_hero', { ascending: false })
    : { data: [] };
  const byProduct = new Map<string, { color_name: string; color_hex: string | null; images: string[]; is_hero: boolean }[]>();
  for (const v of variantRows ?? []) {
    const list = byProduct.get(v.product_id) ?? [];
    list.push(v);
    byProduct.set(v.product_id, list);
  }
  const heroPath = (id: string) => {
    const vs = byProduct.get(id) ?? [];
    return (vs.find((v) => v.is_hero && v.images.length) ?? vs.find((v) => v.images.length))?.images[0] ?? null;
  };
  const urls = await signImagePaths(ids.map(heroPath).filter((p): p is string => !!p));

  const cards: CatalogueCard[] = page.map((r) => {
    const hero = heroPath(r.id);
    const card: CatalogueCard = {
      id: r.id,
      sku_code: r.sku_code as string,
      name: r.name as string,
      brand: r.brand as Brand,
      sub_brand: (r.sub_brand as string | null) ?? null,
      heroUrl: hero ? urls[hero] ?? null : null,
      swatches: (byProduct.get(r.id) ?? []).map((v) => ({ name: v.color_name, hex: v.color_hex })),
    };
    if (viewer.priced && viewer.priceMode) card.price = toPrice(r, viewer.priceMode);
    return card;
  });

  return { cards: guardPricePayload(cards, payloadAccess(viewer), 'catalogue'), hasMore };
}

/** Resolve a sticker/URL SKU (product SKU or colour SKU) to a product id the viewer may see. */
export async function resolveSku(viewer: Viewer, sku: string): Promise<{ productId: string; variantSku: string | null } | null> {
  const supabase = await createClient();
  const isAdmin = viewer.profile.role === 'super_admin' && !viewer.presenting;
  // Admin may open hidden products through the base tables; everyone else uses the public views.
  const variantSource = isAdmin ? 'product_variants' : 'product_variants_public';
  const productSource = isAdmin ? 'products' : 'products_public';

  const { data: v } = await supabase.from(variantSource).select('product_id, variant_sku').eq('variant_sku', sku).maybeSingle();
  if (v) return { productId: v.product_id, variantSku: v.variant_sku };
  const { data: p } = await supabase.from(productSource).select('id').eq('sku_code', sku).maybeSingle();
  return p ? { productId: p.id, variantSku: null } : null;
}

export async function getProductDetail(viewer: Viewer, productId: string): Promise<ProductDetail | null> {
  const supabase = await createClient();
  const priced = viewer.priced && viewer.priceMode;
  const isAdmin = viewer.profile.role === 'super_admin' && !viewer.presenting;

  const productQuery = priced
    ? supabase.from(pricedSource(viewer)).select(`${DETAIL_COLS}, gst_rate, ${priceCols(viewer.priceMode!)}`).eq('id', productId)
    : supabase.from('products_public').select(DETAIL_COLS).eq('id', productId);
  const variantQuery = priced
    ? supabase.from('product_variants').select('id, variant_sku, color_name, color_hex, is_hero, images, is_active, price_delta').eq('product_id', productId)
    : supabase.from('product_variants_public').select('id, variant_sku, color_name, color_hex, is_hero, images, is_active').eq('product_id', productId);

  const [{ data: row }, { data: variantRows }] = await Promise.all([
    (isAdmin ? productQuery : productQuery.eq('is_active', true)).maybeSingle(),
    variantQuery.order('is_hero', { ascending: false }).order('variant_sku'),
  ]);
  if (!row) return null;
  const r = row as unknown as Record<string, unknown>;

  const variants = ((variantRows ?? []) as unknown as (Record<string, unknown> & { images: string[]; is_active: boolean })[]).filter(
    (v) => v.is_active || isAdmin,
  );
  const urls = await signImagePaths(variants.flatMap((v) => v.images));

  const detail: ProductDetail = {
    id: r.id as string,
    sku_code: r.sku_code as string,
    name: r.name as string,
    brand: r.brand as Brand,
    sub_brand: (r.sub_brand as string | null) ?? null,
    categories: (r.categories as string[]) ?? [],
    description: (r.description as string | null) ?? null,
    specs: Object.fromEntries(Object.entries((r.specs as Record<string, unknown>) ?? {}).map(([k, v]) => [k, String(v ?? '')]).filter(([, v]) => v)),
    manufacturer_info: (r.manufacturer_info as string | null) ?? null,
    pieces_per_set: Number(r.pieces_per_set ?? 1),
    is_active: Boolean(r.is_active),
    variants: variants.map((v) => {
      const out: DetailVariant = {
        id: v.id as string,
        variant_sku: v.variant_sku as string,
        color_name: v.color_name as string,
        color_hex: (v.color_hex as string | null) ?? null,
        is_hero: Boolean(v.is_hero),
        images: v.images.map((p) => urls[p]).filter(Boolean),
      };
      if (priced) out.price = toPrice(r, viewer.priceMode!, Number(v.price_delta ?? 0));
      return out;
    }),
  };
  if (priced) detail.gst_rate = Number(r.gst_rate);
  return guardPricePayload(detail, payloadAccess(viewer), 'product');
}

type HitRow = { id: string; sku_code: string; name: string; brand: Brand };

/**
 * Top-bar suggestions and the claim picker. Price-free for every role. Every word must match (name, SKU, colour SKU, colour
 * name, category, tag); when nothing does, a typo-tolerant pass runs (search_products_fuzzy: "Stanly" finds Stanley).
 * `colours: true` adds each hit's active colours (SKU, name, swatch, photo) so the claim form can pick one without a sticker.
 */
export async function searchProducts(term: string, limit = 8, opts: { colours?: boolean } = {}): Promise<SearchHit[]> {
  const t = sanitizeSearch(term);
  if (t.length < 2) return [];
  const supabase = await createClient();
  const matches = await variantMatches(supabase, t);
  const { data } = await supabase
    .from('products_public')
    .select('id, sku_code, name, brand')
    .or(searchFilter(t, matches.map((m) => m.product_id)))
    .order('name')
    .limit(limit);
  let rows = (data ?? []) as HitRow[];
  if (!rows.length && t.length >= 3) {
    const { data: fuzzy } = await supabase.rpc('search_products_fuzzy', { p_term: t, p_limit: limit });
    rows = ((fuzzy ?? []) as HitRow[]).map(({ id, sku_code, name, brand }) => ({ id, sku_code, name, brand }));
  }
  if (!rows.length) return [];

  const { data: vs } = await supabase
    .from('product_variants_public')
    .select('product_id, variant_sku, color_name, color_hex, images, is_hero')
    .in('product_id', rows.map((r) => r.id))
    .order('is_hero', { ascending: false })
    .order('variant_sku');
  const variants = (vs ?? []) as { product_id: string; variant_sku: string; color_name: string; color_hex: string | null; images: string[] }[];
  const thumbPath = new Map<string, string>();
  for (const v of variants) if (!thumbPath.has(v.product_id) && v.images[0]) thumbPath.set(v.product_id, v.images[0]);
  const urls = await signImagePaths([...thumbPath.values(), ...(opts.colours ? variants.map((v) => v.images[0]).filter(Boolean) : [])]);
  const upper = t.toUpperCase();

  return assertPriceFree(
    rows.map((r) => {
      const hit: SearchHit = {
        id: r.id,
        sku_code: r.sku_code,
        name: r.name,
        brand: r.brand,
        thumbUrl: thumbPath.has(r.id) ? urls[thumbPath.get(r.id)!] ?? null : null,
        matchedVariant: matches.find((m) => m.product_id === r.id && m.variant_sku.includes(upper))?.variant_sku ?? null,
      };
      if (opts.colours) {
        hit.colours = variants
          .filter((v) => v.product_id === r.id)
          .map((v) => ({ variant_sku: v.variant_sku, color_name: v.color_name, color_hex: v.color_hex, thumbUrl: v.images[0] ? urls[v.images[0]] ?? null : null }));
      }
      return hit;
    }),
    'search',
  );
}

export type HeroSlide = { url: string; w: number; h: number; fx: number; fy: number };

/**
 * Home hero slides for a catalogue view (uploaded by the owner or catalogue editors in `/admin/products/banners`, as signed URLs,
 * with their size and focal point). Falls back to curated `public/` editorial slides when none are uploaded.
 */
export async function getHeroBannerSlides(view: BrandView): Promise<{ slides: HeroSlide[]; delayMs: number; isCustom: boolean }> {
  const supabase = await createClient();
  const { data } = await supabase.from('app_settings').select('value').eq('key', HERO_BANNERS_KEY).maybeSingle();
  const normalized = normalizeHeroBanners(data?.value);
  const stored = normalized[view];

  if (stored.length > 0) {
    const urls = await signImagePaths(stored.map((x) => x.path));
    const signed = stored.flatMap(({ path, w, h, fx, fy }) => (urls[path] ? [{ url: urls[path], w, h, fx, fy }] : []));
    if (signed.length > 0) return { slides: signed, delayMs: normalized.delayMs, isCustom: true };
  }

  return {
    slides: DEFAULT_PUBLIC_SLIDES.map((p) => ({ url: encodeURI(p), w: 1400, h: 1000, fx: 50, fy: 60 })),
    delayMs: normalized.delayMs,
    isCustom: false,
  };
}

/** Convenience wrapper returning the primary hero banner URL when a custom banner is set. */
export async function getHeroBannerUrl(view: BrandView): Promise<string | null> {
  const res = await getHeroBannerSlides(view);
  return res.isCustom ? (res.slides[0]?.url ?? null) : null;
}
