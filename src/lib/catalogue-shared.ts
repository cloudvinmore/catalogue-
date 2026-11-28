// Shared (client + server) catalogue constants and payload types. No server imports here.
import type { Brand } from '@/lib/types';

/** Brand views. GENERAL (agency brands) is always included in WESTLA / WONDERWOOD / BOTH. */
export const BRAND_VIEWS = ['WESTLA', 'WONDERWOOD', 'BOTH', 'GENERAL'] as const;
export type BrandView = (typeof BRAND_VIEWS)[number];
export const DEFAULT_BRAND_VIEW: BrandView = 'BOTH';
export const BRAND_COOKIE = 'indfurn_brand';

export const BRAND_VIEW_LABEL: Record<BrandView, string> = {
  WESTLA: 'Westla',
  WONDERWOOD: 'Wonderwood',
  BOTH: 'Both',
  GENERAL: 'General only',
};

export function brandsForView(view: BrandView): Brand[] {
  switch (view) {
    case 'WESTLA':
      return ['WESTLA', 'GENERAL'];
    case 'WONDERWOOD':
      return ['WONDERWOOD', 'GENERAL'];
    case 'GENERAL':
      return ['GENERAL'];
    default:
      return ['WESTLA', 'WONDERWOOD', 'GENERAL'];
  }
}

export function parseBrandView(value: unknown): BrandView | null {
  const v = typeof value === 'string' ? value.toUpperCase() : '';
  return (BRAND_VIEWS as readonly string[]).includes(v) ? (v as BrandView) : null;
}

/**
 * Price presentation for sales/admin (until M4 sets it from the active customer):
 *   'mrp'    → MRP only (safe to show retail customers / architects). DP is NOT fetched.
 *   'dealer' → DP + reference MRP (B2B dealers).
 */
export type PriceMode = 'mrp' | 'dealer';
export const PRICE_MODE_COOKIE = 'indfurn_price_mode';

/** Present only for sales/admin. `dp` present only in 'dealer' mode. */
export type Price = { mrp: number; dp?: number };

export type Swatch = { name: string; hex: string | null };

export type CatalogueCard = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  sub_brand: string | null;
  heroUrl: string | null;
  swatches: Swatch[];
  price?: Price;
};

export type DetailVariant = {
  id: string;
  variant_sku: string;
  color_name: string;
  color_hex: string | null;
  is_hero: boolean;
  images: string[]; // signed URLs, main angle first
  price?: Price;
};

export type ProductDetail = {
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
  is_active: boolean;
  gst_rate?: number;
  variants: DetailVariant[];
};

export type SearchHit = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  thumbUrl: string | null;
  matchedVariant: string | null; // variant SKU when the hit came from a colour SKU/name
};

export type CategoryChip = { category: string; products: number };
