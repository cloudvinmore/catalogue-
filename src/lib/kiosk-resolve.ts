// Pure slideshow filter resolver shared by filter options, live count, and /kiosk playback.
// Zero React, zero Supabase, zero server-only so scripts/check-slideshow-filters.ts tests the exact logic.
import { brandsForView, parseBrand, type BrandView } from '@/lib/catalogue-shared';
import { slideshowFilterSchema } from '@/lib/kiosk-filter-schema';
import {
  DEFAULT_SLIDESHOW_FILTER,
  SLIDESHOW_AVAILABILITY,
  SLIDESHOW_MAX_SLIDES,
  SLIDESHOW_RECENT_DAYS,
  isPublicSlideshowTag,
  isRealColourName,
  isRealImagePath,
  normalizeColourKey,
  type KioskBrandFilter,
  type KioskSpecHighlight,
  type SlideshowAvailability,
  type SlideshowFilter,
  type SlideshowMrpRange,
  type SlideshowPreviewPayload,
} from '@/lib/kiosk-shared';
import { round2 } from '@/lib/money';
import { SPEC_DEFAULTS, isOutOfStock, outOfStockVariantIds, specPriceProblem, specRows, type SpecKey } from '@/lib/specs';
import type { Brand } from '@/lib/types';

export type RawProductForSlideshow = {
  id: string;
  name: string;
  brand: string;
  sub_brand: string | null;
  categories: string[] | null;
  description: string | null;
  specs: Record<string, unknown> | null;
  pieces_per_set: number | null;
  tags: string[] | null;
  created_at: string | null;
  updated_at?: string | null;
};

export type RawVariantForSlideshow = {
  id: string;
  product_id: string;
  color_name: string | null;
  color_hex: string | null;
  images: string[] | null;
  is_hero?: boolean | null;
  is_active?: boolean | null;
};

/** Effective MRP lookup built strictly from `products_mrp` + `product_variants.price_delta`. Never DP. */
export type SlideshowMrpEntry = {
  mrpPrice: number;
  variantDeltas: Map<string, number>;
};

export type SlideshowResolverContext = {
  lockedBrand: BrandView | null;
  priced: boolean;
  nowMs?: number;
};

export type ResolvedSlideEntry = {
  productId: string;
  variantId: string;
  photoPath: string;
  name: string;
  brand: Brand;
  subBrand: string | null;
  category: string | null;
  description: string | null;
  colours: { name: string; hex: string | null }[];
  highlights: KioskSpecHighlight[];
};

export type ResolvedSlideshow = {
  filter: SlideshowFilter;
  preview: SlideshowPreviewPayload;
  /** Exact surviving entries (product IDs + chosen colour photo), capped at SLIDESHOW_MAX_SLIDES = 200. */
  entries: ResolvedSlideEntry[];
  /** Distinct brands present in `entries` (so playback shows brand pills only when > 1 brand). */
  resultBrands: Brand[];
};

const KIOSK_SPEC_PRIORITY = [
  'dimensions',
  'seat_height',
  'frame_material',
  'finish',
  'availability',
  'moq',
  'packing',
  'assembly',
  'leg_base',
  'weight',
  'warranty',
  'box_dimensions',
  'care',
  'manufacturer',
] as const;

const KIOSK_SPEC_LABEL: Record<string, string> = {
  dimensions: 'Product dimensions',
  frame_material: 'Material',
  finish: 'Finish',
  warranty: 'Warranty',
  availability: 'Availability',
  moq: 'MOQ',
  packing: 'Packing',
  manufacturer: 'Manufacturer',
  leg_base: 'Base',
  weight: 'Product weight',
};

const DAY_MS = 86_400_000;
const AVAILABILITY_BY_LOWER = new Map<string, SlideshowAvailability>(
  SLIDESHOW_AVAILABILITY.map((a) => [a.toLowerCase(), a]),
);
const BRAND_ORDER: readonly Brand[] = ['WESTLA', 'WONDERWOOD', 'GENERAL'];

export function buildSlideshowHighlights(
  specs: Record<string, unknown> | null | undefined,
  piecesPerSet: number,
): KioskSpecHighlight[] {
  const safeRows = specRows(specs).filter(
    (r) => !specPriceProblem(r.label, r.value) && r.value !== SPEC_DEFAULTS[r.key as SpecKey],
  );
  const byKey = new Map(safeRows.map((r) => [r.key, r]));
  const ordered: KioskSpecHighlight[] = [];
  const used = new Set<string>();

  for (const key of KIOSK_SPEC_PRIORITY) {
    const row = byKey.get(key);
    if (!row) continue;
    used.add(key);
    ordered.push({ label: KIOSK_SPEC_LABEL[key] ?? row.label, value: row.value });
    if (ordered.length >= 4) return ordered;
  }
  for (const row of safeRows) {
    if (used.has(row.key)) continue;
    ordered.push({ label: row.label, value: row.value });
    if (ordered.length >= 4) return ordered;
  }
  if (piecesPerSet > 1 && ordered.length < 4) {
    ordered.push({ label: 'Set', value: `${piecesPerSet} pieces` });
  }
  return ordered;
}

/** One tidy sentence-sized line from a stored description, or null when too short or looks like a price. */
export function describeSlideshowProduct(raw: string | null | undefined): string | null {
  const text = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (text.length < 20 || specPriceProblem('Description', text)) return null;
  if (text.length <= 150) return text;
  const cut = text.slice(0, 150);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 100)).replace(/[\s,;:.-]+$/, '')}…`;
}

function singleLockedBrand(view: BrandView | null): Exclude<KioskBrandFilter, 'ALL'> | null {
  if (view === 'WESTLA' || view === 'WONDERWOOD' || view === 'GENERAL') return view;
  return null;
}

function normalizeAvailability(raw: unknown): SlideshowAvailability | null {
  if (typeof raw !== 'string') return null;
  return AVAILABILITY_BY_LOWER.get(raw.replace(/\s+/g, ' ').trim().toLowerCase()) ?? null;
}

function isRecentlyAdded(createdAt: string | null | undefined, nowMs: number): boolean {
  if (!createdAt) return false;
  const ts = Date.parse(createdAt);
  if (!Number.isFinite(ts)) return false;
  const age = nowMs - ts;
  return age >= -DAY_MS && age <= SLIDESHOW_RECENT_DAYS * DAY_MS;
}

function dedupeStrings(values: readonly string[], keyFn: (s: string) => string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    const clean = v.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const k = keyFn(clean);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(clean);
  }
  return out;
}

/**
 * Validates and enforces server-side rules on any client-supplied slideshow filter:
 * - Single-brand lock (`lockedBrandView`) always overrides client `brand`.
 * - When `!ctx.priced`, any client `mrp` range is completely dropped (no `mrp` key at all).
 * - Generic colours ("Standard") and internal/non-public tags are dropped before querying.
 */
export function sanitizeSlideshowFilter(
  rawInput: unknown,
  ctx: SlideshowResolverContext,
): SlideshowFilter {
  const parsed = slideshowFilterSchema.safeParse(rawInput ?? {});
  const base = parsed.success ? parsed.data : DEFAULT_SLIDESHOW_FILTER;
  const locked = singleLockedBrand(ctx.lockedBrand);
  const cleanColour = base.colour && isRealColourName(base.colour) ? base.colour.replace(/\s+/g, ' ').trim() : null;
  const cleanTags = dedupeStrings(base.tags.filter(isPublicSlideshowTag), (t) => t.toLowerCase());
  const cleanCategories = dedupeStrings(base.categories, (c) => c.toLowerCase());
  const cleanAvailability = [...new Set(base.availability)];

  const filter: SlideshowFilter = {
    brand: locked ?? base.brand,
    categories: cleanCategories,
    colour: cleanColour,
    availability: cleanAvailability,
    recentlyAdded: base.recentlyAdded,
    tags: cleanTags,
  };

  // MRP Guards #1 & #2: attach `mrp` strictly when priced AND at least one bound is provided.
  if (ctx.priced && base.mrp && (base.mrp.min != null || base.mrp.max != null)) {
    const mrp: { min?: number | null; max?: number | null } = {};
    if (base.mrp.min != null) mrp.min = base.mrp.min;
    if (base.mrp.max != null) mrp.max = base.mrp.max;
    filter.mrp = mrp;
  }

  return filter;
}

type QualifyingVariant = {
  id: string;
  colorName: string | null;
  colorKey: string | null;
  colorHex: string | null;
  isHero: boolean;
  photoPath: string;
};

type QualifyingProduct = {
  raw: RawProductForSlideshow;
  brand: Brand;
  name: string;
  categories: string[];
  categoryKeys: Set<string>;
  publicTags: string[];
  publicTagKeys: Set<string>;
  availability: SlideshowAvailability | null;
  recent: boolean;
  variants: QualifyingVariant[];
  defaultVariant: QualifyingVariant;
  displayColours: { name: string; hex: string | null }[];
};

function compareProductsNewestFirst(a: QualifyingProduct, b: QualifyingProduct): number {
  const ta = Date.parse(a.raw.updated_at ?? a.raw.created_at ?? '') || 0;
  const tb = Date.parse(b.raw.updated_at ?? b.raw.created_at ?? '') || 0;
  if (tb !== ta) return tb - ta;
  const byName = a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  if (byName !== 0) return byName;
  return a.raw.id.localeCompare(b.raw.id);
}

/**
 * Single source of truth for slideshow options, live count, and /kiosk slides.
 *
 * Coverage rule (Batch 3): requires only a non-empty name, in-stock product availability,
 * and at least one active, in-stock variant with a real photo (removes the old 2-detail gate).
 * All active filters are applied BEFORE capping to SLIDESHOW_MAX_SLIDES (200).
 */
export function resolveSlideshowPool(
  products: readonly RawProductForSlideshow[],
  variants: readonly RawVariantForSlideshow[],
  rawFilter: unknown,
  ctx: SlideshowResolverContext,
  mrpMap?: ReadonlyMap<string, SlideshowMrpEntry>,
): ResolvedSlideshow {
  const nowMs = ctx.nowMs ?? Date.now();
  const filter = sanitizeSlideshowFilter(rawFilter, ctx);
  const lockedSingle = singleLockedBrand(ctx.lockedBrand);
  const permittedBrands = new Set<Brand>(ctx.lockedBrand ? brandsForView(ctx.lockedBrand) : BRAND_ORDER);

  // Index active variants per product.
  const variantsByProduct = new Map<string, RawVariantForSlideshow[]>();
  for (const v of variants) {
    if (v.is_active === false) continue;
    const list = variantsByProduct.get(v.product_id);
    if (list) list.push(v);
    else variantsByProduct.set(v.product_id, [v]);
  }

  // Step 1: Build the permitted qualifying pool (brand lock + stock + name + real photo).
  const pool: QualifyingProduct[] = [];
  for (const p of products) {
    const name = p.name?.trim();
    if (!name) continue;
    const brand: Brand = parseBrand(p.brand) ?? 'GENERAL';
    if (!permittedBrands.has(brand)) continue;
    if (isOutOfStock(p.specs?.availability)) continue;

    const oosIds = new Set(outOfStockVariantIds(p.specs));
    const pVariants = variantsByProduct.get(p.id) ?? [];
    const qualifyingVariants: QualifyingVariant[] = [];
    for (const v of pVariants) {
      if (oosIds.has(v.id.toLowerCase())) continue;
      const photoPath = (v.images ?? []).find(isRealImagePath);
      if (!photoPath) continue;
      const rawColour = (v.color_name ?? '').replace(/\s+/g, ' ').trim();
      const realColour = isRealColourName(rawColour);
      qualifyingVariants.push({
        id: v.id,
        colorName: realColour ? rawColour : null,
        colorKey: realColour ? normalizeColourKey(rawColour) : null,
        colorHex: v.color_hex ?? null,
        isHero: Boolean(v.is_hero),
        photoPath,
      });
    }
    if (!qualifyingVariants.length) continue;

    // Hero variant first among available photo-bearing variants.
    qualifyingVariants.sort((a, b) => Number(b.isHero) - Number(a.isHero));
    const defaultVariant = qualifyingVariants[0];

    const categories = dedupeStrings(p.categories ?? [], (c) => c.toLowerCase());
    const publicTags = dedupeStrings((p.tags ?? []).filter(isPublicSlideshowTag), (t) => t.toLowerCase());

    const displayColours: { name: string; hex: string | null }[] = [];
    const seenColourKeys = new Set<string>();
    for (const qv of qualifyingVariants) {
      if (!qv.colorName || !qv.colorKey || seenColourKeys.has(qv.colorKey)) continue;
      seenColourKeys.add(qv.colorKey);
      displayColours.push({ name: qv.colorName, hex: qv.colorHex });
    }

    pool.push({
      raw: p,
      brand,
      name,
      categories,
      categoryKeys: new Set(categories.map((c) => c.toLowerCase())),
      publicTags,
      publicTagKeys: new Set(publicTags.map((t) => t.toLowerCase())),
      availability: normalizeAvailability(p.specs?.availability),
      recent: isRecentlyAdded(p.created_at, nowMs),
      variants: qualifyingVariants,
      defaultVariant,
      displayColours,
    });
  }

  pool.sort(compareProductsNewestFirst);

  // Step 2: Derive filter options strictly from the permitted pool.
  const brandCounts = new Map<Brand, number>();
  const categoryGroups = new Map<string, { value: string; count: number }>();
  const colourGroups = new Map<string, { products: Set<string>; spellings: Map<string, { n: number; hex: string | null }> }>();
  const availabilityCounts = new Map<SlideshowAvailability, number>();
  const tagGroups = new Map<string, { spellings: Map<string, number>; products: Set<string> }>();
  let recentCount = 0;
  let mrpMin = Infinity;
  let mrpMax = -Infinity;

  for (const item of pool) {
    brandCounts.set(item.brand, (brandCounts.get(item.brand) ?? 0) + 1);
    if (item.recent) recentCount++;

    if (item.availability) {
      availabilityCounts.set(item.availability, (availabilityCounts.get(item.availability) ?? 0) + 1);
    }

    for (const cat of item.categories) {
      const key = cat.toLowerCase();
      const prev = categoryGroups.get(key);
      if (prev) prev.count++;
      else categoryGroups.set(key, { value: cat, count: 1 });
    }

    for (const qv of item.variants) {
      if (!qv.colorName || !qv.colorKey) continue;
      let group = colourGroups.get(qv.colorKey);
      if (!group) {
        group = { products: new Set(), spellings: new Map() };
        colourGroups.set(qv.colorKey, group);
      }
      group.products.add(item.raw.id);
      const sp = group.spellings.get(qv.colorName) ?? { n: 0, hex: qv.colorHex };
      sp.n += 1;
      sp.hex ??= qv.colorHex;
      group.spellings.set(qv.colorName, sp);
    }

    for (const tag of item.publicTags) {
      const key = tag.toLowerCase();
      let group = tagGroups.get(key);
      if (!group) {
        group = { spellings: new Map(), products: new Set() };
        tagGroups.set(key, group);
      }
      group.products.add(item.raw.id);
      group.spellings.set(tag, (group.spellings.get(tag) ?? 0) + 1);
    }

    // MRP Guards #1, #2, #3: touch MRP map strictly when priced. Uses each pool item's default
    // shown variant so the pool min/max hints stay consistent with all other pool-level options.
    if (ctx.priced && mrpMap) {
      const entry = mrpMap.get(item.raw.id);
      if (entry && Number.isFinite(entry.mrpPrice)) {
        const delta = entry.variantDeltas.get(item.defaultVariant.id) ?? 0;
        const eff = round2(entry.mrpPrice + delta);
        if (eff < mrpMin) mrpMin = eff;
        if (eff > mrpMax) mrpMax = eff;
      }
    }
  }

  const availableBrands = BRAND_ORDER.filter((b) => (brandCounts.get(b) ?? 0) > 0);
  const brands: KioskBrandFilter[] = lockedSingle
    ? [lockedSingle]
    : availableBrands.length > 1
      ? ['ALL', ...availableBrands]
      : availableBrands.length === 1
        ? [availableBrands[0]]
        : ['ALL'];

  const categories = [...categoryGroups.values()].sort(
    (a, b) => b.count - a.count || a.value.localeCompare(b.value, 'en', { sensitivity: 'base' }),
  );

  const colours = [...colourGroups.values()]
    .map((g) => {
      const [name, best] = [...g.spellings.entries()].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]))[0];
      return { name, hex: best.hex, count: g.products.size };
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

  const availability = SLIDESHOW_AVAILABILITY.map((value) => ({
    value,
    count: availabilityCounts.get(value) ?? 0,
  }));

  // Public tags only surface when shared by >= 2 products in the pool (prevents one-off internal notes).
  const tags = [...tagGroups.values()]
    .filter((g) => g.products.size >= 2)
    .map((g) => {
      const [value] = [...g.spellings.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      return { value, count: g.products.size };
    })
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, 'en', { sensitivity: 'base' }));

  const recentAvailable = recentCount > 0 && recentCount < pool.length;

  // Step 3: Apply ALL active filters before capping.
  const selectedCatKeys = new Set(filter.categories.map((c) => c.toLowerCase()));
  const selectedColourKey = filter.colour ? normalizeColourKey(filter.colour) : null;
  const selectedAvailability = new Set(filter.availability);
  const selectedTagKeys = new Set(filter.tags.map((t) => t.toLowerCase()));
  const activeMrp = ctx.priced && filter.mrp ? filter.mrp : null;
  const hasMrpBound = Boolean(activeMrp && (activeMrp.min != null || activeMrp.max != null));

  const matchedIds: { id: string; variantId: string }[] = [];
  const itemById = new Map<string, QualifyingProduct>();
  const chosenVariantById = new Map<string, QualifyingVariant>();

  for (const item of pool) {
    if (filter.brand !== 'ALL' && item.brand !== filter.brand) continue;
    if (selectedCatKeys.size > 0 && ![...selectedCatKeys].some((k) => item.categoryKeys.has(k))) continue;
    if (selectedAvailability.size > 0 && (!item.availability || !selectedAvailability.has(item.availability))) continue;
    if (filter.recentlyAdded && !item.recent) continue;
    if (selectedTagKeys.size > 0 && ![...selectedTagKeys].some((k) => item.publicTagKeys.has(k))) continue;

    // Colour filter: product must offer that real, available, photo-bearing colour — AND display that colour's own photo.
    let chosenVariant = item.defaultVariant;
    if (selectedColourKey) {
      const matchedVariant = item.variants.find((qv) => qv.colorKey === selectedColourKey);
      if (!matchedVariant) continue;
      chosenVariant = matchedVariant;
    }

    // MRP Guard #3 & #4: match against products_mrp + shown colour's price_delta; ONLY ids leave this step.
    if (hasMrpBound && activeMrp) {
      const entry = mrpMap?.get(item.raw.id);
      if (!entry || !Number.isFinite(entry.mrpPrice)) continue;
      const delta = entry.variantDeltas.get(chosenVariant.id) ?? 0;
      const effectiveMrp = round2(entry.mrpPrice + delta);
      if (activeMrp.min != null && effectiveMrp < activeMrp.min) continue;
      if (activeMrp.max != null && effectiveMrp > activeMrp.max) continue;
    }

    matchedIds.push({ id: item.raw.id, variantId: chosenVariant.id });
    itemById.set(item.raw.id, item);
    chosenVariantById.set(item.raw.id, chosenVariant);
  }

  // Step 4: Cap to SLIDESHOW_MAX_SLIDES (200) AFTER filtering.
  const capped = matchedIds.length > SLIDESHOW_MAX_SLIDES;
  const finalIds = matchedIds.slice(0, SLIDESHOW_MAX_SLIDES);

  // Step 5: Construct price-free slide entries solely from the surviving IDs and price-free rows.
  const entries: ResolvedSlideEntry[] = [];
  const resultBrandSet = new Set<Brand>();
  for (const { id } of finalIds) {
    const item = itemById.get(id)!;
    const chosenVariant = chosenVariantById.get(id)!;
    resultBrandSet.add(item.brand);
    entries.push({
      productId: item.raw.id,
      variantId: chosenVariant.id,
      photoPath: chosenVariant.photoPath,
      name: item.name,
      brand: item.brand,
      subBrand: item.raw.sub_brand ?? null,
      category: item.categories[0] ?? null,
      description: describeSlideshowProduct(item.raw.description),
      colours: item.displayColours,
      highlights: buildSlideshowHighlights(item.raw.specs, Number(item.raw.pieces_per_set ?? 1)),
    });
  }

  // MRP Guard #2: return NO `mrp` key at all when unpriced (or when no priced rows exist in pool).
  const preview: SlideshowPreviewPayload = {
    total: entries.length,
    capped,
    poolTotal: pool.length,
    lockedBrand: lockedSingle,
    brands,
    categories,
    colours,
    availability,
    recentAvailable,
    recentCount,
    tags,
  };
  if (ctx.priced && Number.isFinite(mrpMin) && Number.isFinite(mrpMax)) {
    const mrp: SlideshowMrpRange = { min: Math.floor(mrpMin), max: Math.ceil(mrpMax) };
    preview.mrp = mrp;
  }

  return {
    filter,
    preview,
    entries,
    resultBrands: BRAND_ORDER.filter((b) => resultBrandSet.has(b)),
  };
}
