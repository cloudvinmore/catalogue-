// Per-dealer catalogue access rules (migration 055). Pure and client-safe: no React, no server imports.
// Predicates mirror app.catalogue_price_ok, app.dealer_product_in_scope and app.dealer_variant_in_scope in SQL.
import { z } from 'zod';
import { DEALER_BRANDS, brandNames, type DealerRecord } from './shared';
import { formatRupees, round2 } from '@/lib/money';
import { BRANDS, type Brand } from '@/lib/types';

export type PriceBasis = 'MRP' | 'DP';
export type FilterMode = 'EXCLUDE' | 'INCLUDE';
export type PriceLimit = { basis: PriceBasis; min: number | null; max: number | null };
export type LockedPriceLimit = { locked: true };

/** As admin_list_dealers returns it: `price` null = no limit, `{ locked: true }` = a limit this person may not see. */
export type CatalogueAccess = {
  categories: string[] | null;
  mode: FilterMode;
  hidden_product_ids: string[];
  allowed_product_ids: string[];
  hidden_variant_ids: string[];
  price: PriceLimit | LockedPriceLimit | null;
  updated_at: string | null;
};

export type AccessDraft = Omit<CatalogueAccess, 'updated_at'> & { brands: Brand[] };

export type IndexVariant = {
  id: string;
  variant_sku: string;
  color_name: string;
  color_hex?: string;
  price_delta?: number;
};

export type IndexProduct = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  categories: string[];
  availability?: string;
  heroUrl: string | null;
  mrp_price?: number;
  dp_price?: number;
  variants: IndexVariant[];
};

export type CatalogueIndex = {
  can: { mrp: boolean; dp: boolean };
  products: IndexProduct[];
};

export const ACCESS_CAPS = {
  categories: 100,
  categoryLength: 60,
  hiddenProducts: 2000,
  allowedProducts: 2000,
  hiddenVariants: 5000,
  maxPrice: 999_999_999,
} as const;

export const DEFAULT_ACCESS: CatalogueAccess = {
  categories: null,
  mode: 'EXCLUDE',
  hidden_product_ids: [],
  allowed_product_ids: [],
  hidden_variant_ids: [],
  price: null,
  updated_at: null,
};

const orderedBrands = (brands: readonly Brand[]): Brand[] => DEALER_BRANDS.map((b) => b.value).filter((b) => brands.includes(b));

const uniqueStrings = (items: readonly string[]): string[] => [...new Set(items)];

const sameSet = (a: readonly string[], b: readonly string[]): boolean => {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size !== sb.size) return false;
  for (const item of sa) if (!sb.has(item)) return false;
  return true;
};

export const isLockedPrice = (price: CatalogueAccess['price']): price is LockedPriceLimit => price !== null && 'locked' in price;

function samePrice(a: CatalogueAccess['price'], b: CatalogueAccess['price']): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  if (isLockedPrice(a) || isLockedPrice(b)) return isLockedPrice(a) && isLockedPrice(b);
  return a.basis === b.basis && a.min === b.min && a.max === b.max;
}

/** Returns the price limit only when this viewer may read its basis and at least one bound is set. */
export function priceVisible(limit: CatalogueAccess['price'], can: { mrp: boolean; dp: boolean }): PriceLimit | null {
  if (!limit || isLockedPrice(limit)) return null;
  if (limit.min === null && limit.max === null) return null;
  if (limit.basis === 'DP') return can.dp ? limit : null;
  return can.mrp ? limit : null;
}

/** Fresh draft from a dealer record; firms from before migration 055 fall back to defaults. */
export function accessFromRecord(record: Pick<DealerRecord, 'allowed_brands' | 'catalogue_access'>): AccessDraft {
  const a = record.catalogue_access;
  const brands = orderedBrands(record.allowed_brands);
  if (!a) {
    return {
      brands,
      categories: null,
      mode: 'EXCLUDE',
      hidden_product_ids: [],
      allowed_product_ids: [],
      hidden_variant_ids: [],
      price: null,
    };
  }
  return {
    brands,
    categories: a.categories === null ? null : [...a.categories],
    mode: a.mode === 'INCLUDE' ? 'INCLUDE' : 'EXCLUDE',
    hidden_product_ids: [...a.hidden_product_ids],
    allowed_product_ids: [...a.allowed_product_ids],
    hidden_variant_ids: [...a.hidden_variant_ids],
    price: a.price === null ? null : isLockedPrice(a.price) ? { locked: true } : { ...a.price },
  };
}

/** True when no rule narrows allowed_brands (mirrors v_has_rule in SQL). */
export function isDefaultAccess(draft: Omit<AccessDraft, 'brands'>): boolean {
  return (
    draft.categories === null &&
    draft.mode === 'EXCLUDE' &&
    draft.hidden_product_ids.length === 0 &&
    draft.allowed_product_ids.length === 0 &&
    draft.hidden_variant_ids.length === 0 &&
    draft.price === null
  );
}

/** Order-independent equality across brands and every access rule. */
export function sameAccess(a: AccessDraft, b: AccessDraft): boolean {
  const sameCategories = a.categories === null && b.categories === null ? true : a.categories !== null && b.categories !== null ? sameSet(a.categories, b.categories) : false;
  return (
    sameSet(a.brands, b.brands) &&
    sameCategories &&
    a.mode === b.mode &&
    sameSet(a.hidden_product_ids, b.hidden_product_ids) &&
    sameSet(a.allowed_product_ids, b.allowed_product_ids) &&
    sameSet(a.hidden_variant_ids, b.hidden_variant_ids) &&
    samePrice(a.price, b.price)
  );
}

/** Mirrors app.catalogue_price_ok(p_price, p_min, p_max). */
export function cataloguePriceOk(price: number | null | undefined, min: number | null, max: number | null): boolean {
  if (min === null && max === null) return true;
  if (price == null || !Number.isFinite(price)) return false;
  return (min === null || price >= min) && (max === null || price <= max);
}

/**
 * Mirrors `p.brand = any(a_brands) and app.dealer_product_in_scope(...)`.
 * A locked or unreadable price limit is ignored, matching the server zero-visible guard.
 */
export function productInScope(p: IndexProduct, draft: AccessDraft, can: { mrp: boolean; dp: boolean }): boolean {
  if (!draft.brands.includes(p.brand)) return false;
  if (draft.categories !== null && !p.categories.some((c) => draft.categories!.includes(c))) return false;
  if (draft.mode === 'INCLUDE') {
    if (!draft.allowed_product_ids.includes(p.id)) return false;
  } else if (draft.hidden_product_ids.includes(p.id)) {
    return false;
  }
  const limit = priceVisible(draft.price, can);
  if (!limit) return true;
  const base = limit.basis === 'DP' ? p.dp_price : p.mrp_price;
  return cataloguePriceOk(base, limit.min, limit.max);
}

/**
 * Mirrors app.dealer_variant_in_scope(...).
 * A locked or unreadable price limit is ignored, matching the server zero-visible guard.
 */
export function variantInScope(v: IndexVariant, p: IndexProduct, draft: AccessDraft, can: { mrp: boolean; dp: boolean }): boolean {
  if (draft.hidden_variant_ids.includes(v.id)) return false;
  const limit = priceVisible(draft.price, can);
  if (!limit) return true;
  const base = limit.basis === 'DP' ? p.dp_price : p.mrp_price;
  if (base == null || !Number.isFinite(base)) return false;
  return cataloguePriceOk(round2(base + (v.price_delta ?? 0)), limit.min, limit.max);
}

/**
 * Products and colours visible under `draft` (mirrors dealer_products / dealer_variants and app.catalogue_access_count):
 * a product with active colours needs at least one visible colour; a product with no colours stays visible.
 */
export function visibleSet(index: CatalogueIndex, draft: AccessDraft): { products: Set<string>; variants: Set<string> } {
  const products = new Set<string>();
  const variants = new Set<string>();
  for (const p of index.products) {
    if (!productInScope(p, draft, index.can)) continue;
    if (p.variants.length === 0) {
      products.add(p.id);
      continue;
    }
    const vis = p.variants.filter((v) => variantInScope(v, p, draft, index.can));
    if (vis.length === 0) continue;
    products.add(p.id);
    for (const v of vis) variants.add(v.id);
  }
  return { products, variants };
}

/** Visible model count for each brand under the current non-brand filters (so unselected pills show live counts too). */
export function countByBrand(index: CatalogueIndex, draft: AccessDraft): Record<Brand, number> {
  const out = { WESTLA: 0, WONDERWOOD: 0, GENERAL: 0 } satisfies Record<Brand, number>;
  for (const brand of BRANDS) {
    out[brand] = visibleSet(index, { ...draft, brands: [brand] }).products.size;
  }
  return out;
}

/** Visible model count for each category present on the selected brands (ignoring the current category selection). */
export function countByCategory(index: CatalogueIndex, draft: AccessDraft): { category: string; count: number }[] {
  const categories = new Set<string>();
  for (const p of index.products) {
    if (!draft.brands.includes(p.brand)) continue;
    for (const c of p.categories) categories.add(c);
  }
  return [...categories]
    .map((category) => ({
      category,
      count: visibleSet(index, { ...draft, categories: [category] }).products.size,
    }))
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
}

function priceChip(price: CatalogueAccess['price']): string | null {
  if (!price) return null;
  if (isLockedPrice(price)) return 'Price limit applies';
  const basis = price.basis === 'DP' ? 'DP' : 'MRP';
  if (price.min !== null && price.max !== null) return `${formatRupees(price.min)}–${formatRupees(price.max)} ${basis}`;
  if (price.max !== null) return `≤ ${formatRupees(price.max)} ${basis}`;
  if (price.min !== null) return `≥ ${formatRupees(price.min)} ${basis}`;
  return null;
}

/** Concise chips describing the active access configuration. */
export function accessChips(draft: AccessDraft): string[] {
  const chips: string[] = DEALER_BRANDS.filter((b) => draft.brands.includes(b.value)).map((b) => b.label);
  if (draft.categories !== null && draft.categories.length > 0) {
    chips.push(draft.categories.length === 1 ? '1 category' : `${draft.categories.length} categories`);
  }
  const p = priceChip(draft.price);
  if (p) chips.push(p);
  if (draft.mode === 'INCLUDE') {
    chips.push(`${draft.allowed_product_ids.length} selected`);
  } else if (draft.hidden_product_ids.length > 0) {
    chips.push(`${draft.hidden_product_ids.length} hidden`);
  }
  if (draft.hidden_variant_ids.length > 0) {
    chips.push(`${draft.hidden_variant_ids.length} ${draft.hidden_variant_ids.length === 1 ? 'colour' : 'colours'} hidden`);
  }
  return chips;
}

/** Manage-dialog row text (no count, so it never implies hidden-limit counts). */
export function accessSummary(draft: AccessDraft): string {
  if (isDefaultAccess(draft)) return `All products · ${brandNames(draft.brands) || 'None'}`;
  return accessChips(draft).join(' · ');
}

function shortRupees(n: number): string {
  const fmt = (v: number) => (Number.isInteger(v) ? String(v) : String(round2(v)).replace(/\.0+$/, ''));
  if (n >= 100_000) return `₹${fmt(n / 100_000)}L`;
  if (n >= 1_000) return `₹${fmt(n / 1_000)}k`;
  return formatRupees(n);
}

/** Compact list-row badge text: null when default, else e.g. "Custom · ≤ ₹25k" or "Custom filter". */
export function accessTag(record: Pick<DealerRecord, 'catalogue_access'>): string | null {
  const a = record.catalogue_access;
  if (!a || isDefaultAccess(a)) return null;
  const p = a.price;
  if (p && !isLockedPrice(p)) {
    if (p.max !== null && p.min === null) return `Custom · ≤ ${shortRupees(p.max)}`;
    if (p.min !== null && p.max === null) return `Custom · ≥ ${shortRupees(p.min)}`;
    if (p.min !== null && p.max !== null) return `Custom · ${shortRupees(p.min)}–${shortRupees(p.max)}`;
  }
  return 'Custom filter';
}

const hasAtMostTwoDecimals = (n: number) => /^\d+(\.\d{1,2})?$/.test(String(n));

const priceBoundSchema = z
  .number()
  .finite('Enter a valid amount')
  .positive('Price limit must be above zero')
  .max(ACCESS_CAPS.maxPrice, 'Price limit is too high')
  .refine(hasAtMostTwoDecimals, 'Use at most 2 decimal places');

const priceLimitSchema = z
  .object({
    basis: z.enum(['MRP', 'DP']),
    min: priceBoundSchema.nullable(),
    max: priceBoundSchema.nullable(),
  })
  .strict()
  .refine((v) => v.min !== null || v.max !== null, { message: 'Enter a minimum or maximum price' })
  .refine((v) => v.min === null || v.max === null || v.min <= v.max, { message: 'Minimum price cannot be above maximum price' });

// Mirrors SQL v_uuid_re in migration 055 (accepts any Postgres UUID, including seeded nil-version ids).
const uuidString = z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, 'Invalid id');

export const catalogueAccessInput = z
  .object({
    brands: z.array(z.enum(BRANDS)).min(1, 'Choose at least one brand').max(BRANDS.length),
    categories: z
      .array(z.string().trim().min(1, 'Choose at least one category, or All categories').max(ACCESS_CAPS.categoryLength, 'Category name is too long'))
      .min(1, 'Choose at least one category, or All categories')
      .max(ACCESS_CAPS.categories, 'Too many categories selected')
      .nullable(),
    mode: z.enum(['EXCLUDE', 'INCLUDE']),
    hidden_product_ids: z.array(uuidString).max(ACCESS_CAPS.hiddenProducts, 'Too many products selected'),
    allowed_product_ids: z.array(uuidString).max(ACCESS_CAPS.allowedProducts, 'Too many products selected'),
    hidden_variant_ids: z.array(uuidString).max(ACCESS_CAPS.hiddenVariants, 'Too many colours selected'),
    price: priceLimitSchema.nullable().optional(),
  })
  .strict();

export type CatalogueAccessPayload = z.infer<typeof catalogueAccessInput>;

/**
 * Builds the JSON payload for admin_set_dealer_catalogue_access.
 * Omits `price` when it is locked, unchanged from `stored`, or null with no stored rule to clear.
 */
export function toRpcPayload(draft: AccessDraft, stored?: AccessDraft | null): CatalogueAccessPayload {
  const payload: CatalogueAccessPayload = {
    brands: orderedBrands(draft.brands),
    categories: draft.categories === null ? null : uniqueStrings(draft.categories.map((c) => c.trim()).filter(Boolean)),
    mode: draft.mode,
    hidden_product_ids: uniqueStrings(draft.hidden_product_ids),
    allowed_product_ids: uniqueStrings(draft.allowed_product_ids),
    hidden_variant_ids: uniqueStrings(draft.hidden_variant_ids),
  };
  if (isLockedPrice(draft.price)) return payload;
  if (stored && samePrice(draft.price, stored.price)) return payload;
  if (!stored && draft.price === null) return payload;
  payload.price = draft.price === null ? null : { basis: draft.price.basis, min: draft.price.min, max: draft.price.max };
  return payload;
}
