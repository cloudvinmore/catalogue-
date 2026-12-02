// Shared (client + server) catalogue constants and payload types. No server imports here.
import type { Brand } from '@/lib/types';

/** Brand views. GENERAL (agency brands) is always included in WESTLA / WONDERWOOD / BOTH. */
export const BRAND_VIEWS = ['WESTLA', 'WONDERWOOD', 'BOTH', 'GENERAL'] as const;
export type BrandView = (typeof BRAND_VIEWS)[number];
export const DEFAULT_BRAND_VIEW: BrandView = 'BOTH';
export const BRAND_COOKIE = 'indfurn_brand';

/** Colour themes (see globals.css `[data-brand-theme]`). `default` serves Both, General and every neutral screen. */
export const BRAND_THEMES = ['vesla', 'wonderwud', 'default'] as const;
export type BrandTheme = (typeof BRAND_THEMES)[number];

/**
 * The ONE place that turns the stored brand enum into what people read. The Postgres enum values (WESTLA, WONDERWOOD, GENERAL)
 * never change, so migrations, RLS, stored products and old QR stickers keep working; only the spelling on screen does.
 */
export const BRAND_DISPLAY: Record<Brand, { name: string; tagline: string | null; theme: BrandTheme }> = {
  WESTLA: { name: 'VESLA', tagline: 'Vividly Modern', theme: 'vesla' },
  WONDERWOOD: { name: 'Wonderwud', tagline: 'Furniture with natural character', theme: 'wonderwud' },
  GENERAL: { name: 'General', tagline: null, theme: 'default' },
};

/** Spellings accepted wherever a person types or imports a brand: the stored value and the new display name. */
const BRAND_ALIASES: Record<string, Brand> = {
  WESTLA: 'WESTLA',
  VESLA: 'WESTLA',
  WONDERWOOD: 'WONDERWOOD',
  WONDERWUD: 'WONDERWOOD',
  GENERAL: 'GENERAL',
};

const aliasKey = (value: unknown) => (typeof value === 'string' ? value.trim().toUpperCase().replace(/[^A-Z]/g, '') : '');

/** "VESLA", "westla", "Wonderwud" ... -> the stored enum value, or null when it is not one of the three brands. */
export function parseBrand(value: unknown): Brand | null {
  return BRAND_ALIASES[aliasKey(value)] ?? null;
}

/** Display name for a stored (or typed) brand. Unknown text is returned unchanged rather than hidden. */
export function formatBrandLabel(brand: Brand | string | null | undefined): string {
  const parsed = parseBrand(brand);
  return parsed ? BRAND_DISPLAY[parsed].name : (brand ?? '');
}

/** Labels for the four catalogue views (the brand pool a salesperson or customer is looking at). */
export const BRAND_VIEW_LABEL: Record<BrandView, string> = {
  WESTLA: BRAND_DISPLAY.WESTLA.name,
  WONDERWOOD: BRAND_DISPLAY.WONDERWOOD.name,
  BOTH: 'All brands',
  GENERAL: 'General only',
};

/** Which colour theme a catalogue view uses. */
export function themeForView(view: BrandView): BrandTheme {
  return view === 'WESTLA' ? 'vesla' : view === 'WONDERWOOD' ? 'wonderwud' : 'default';
}

/** Home hero copy for a catalogue view. `tagline` only where it adds something the headline does not say. */
export const BRAND_VIEW_HERO: Record<BrandView, { badge: string; headline: string; tagline: string | null }> = {
  WESTLA: { badge: BRAND_DISPLAY.WESTLA.name, headline: 'Furniture for modern living', tagline: BRAND_DISPLAY.WESTLA.tagline },
  WONDERWOOD: { badge: BRAND_DISPLAY.WONDERWOOD.name, headline: 'Furniture with natural character', tagline: null },
  BOTH: { badge: BRAND_VIEW_LABEL.BOTH, headline: 'INDFURN Smart Collection', tagline: null },
  GENERAL: { badge: BRAND_DISPLAY.GENERAL.name, headline: 'INDFURN Smart Collection', tagline: null },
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

/** Accepts the stored values and the new spellings (?brand=vesla works), plus BOTH. */
export function parseBrandView(value: unknown): BrandView | null {
  const v = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (v === 'BOTH') return 'BOTH';
  return parseBrand(v);
}

/** Stored shape in app_settings under `hero_banners`. Backward-compatible: each view accepts a legacy string path or string[]. */
export const HERO_BANNERS_KEY = 'hero_banners';
export const MAX_HERO_SLIDES = 6;
export const DEFAULT_BANNER_DELAY_MS = 4500;
export const MIN_BANNER_DELAY_MS = 2500;
export const MAX_BANNER_DELAY_MS = 10000;
export type HeroBannerPaths = Partial<Record<BrandView, string | string[]>> & { delayMs?: number };
export type NormalizedHeroBanners = Record<BrandView, string[]> & { delayMs: number };

/** Default curated editorial lookbook sequence in `public/` when a brand view has no uploaded custom banners. */
export const DEFAULT_PUBLIC_SLIDES = [
  '/Cadeira Chicago - CGS.jpg',
  '/Cadeira Chicago - CGS (1).jpg',
  '/Cadeira Chicago - CGS (2).jpg',
  '/Cadeira Chicago - CGS (3).jpg',
] as const;

/** Storage path of an uploaded banner: `banners/<view>-<stamp>.webp` (a new name per upload, so cached copies never go stale). */
export const HERO_BANNER_PATH_RE = /^banners\/(westla|wonderwood|both|general)-[a-z0-9]{4,16}\.webp$/;

export function clampBannerDelay(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return DEFAULT_BANNER_DELAY_MS;
  return Math.round(Math.min(MAX_BANNER_DELAY_MS, Math.max(MIN_BANNER_DELAY_MS, n)));
}

/** Normalizes both legacy single-string and array hero_banners entries, filtering out invalid/hostile paths. */
export function normalizeHeroBanners(raw: unknown): NormalizedHeroBanners {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out = {
    WESTLA: [] as string[],
    WONDERWOOD: [] as string[],
    BOTH: [] as string[],
    GENERAL: [] as string[],
    delayMs: clampBannerDelay(obj.delayMs),
  } satisfies NormalizedHeroBanners;

  for (const view of BRAND_VIEWS) {
    const val = obj[view];
    const candidates = typeof val === 'string' ? [val] : Array.isArray(val) ? val : [];
    const unique: string[] = [];
    for (const item of candidates) {
      if (typeof item === 'string' && HERO_BANNER_PATH_RE.test(item) && !unique.includes(item)) {
        unique.push(item);
        if (unique.length >= MAX_HERO_SLIDES) break;
      }
    }
    out[view] = unique;
  }

  return out;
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
  /** Only when asked for (`/api/search?colours=1`, the claim picker): the product's active colours, price-free. */
  colours?: SearchColour[];
};

export type SearchColour = { variant_sku: string; color_name: string; color_hex: string | null; thumbUrl: string | null };

export type CategoryChip = { category: string; products: number };

/** Catalogue link for a category. `brand` keeps an explicitly chosen catalogue (?brand=) while the category changes. */
export const categoryHref = (c: string, brand?: string) => `/catalogue?${brand ? `brand=${brand}&` : ''}cat=${encodeURIComponent(c)}`;
