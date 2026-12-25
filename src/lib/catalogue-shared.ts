// Shared (client + server) catalogue constants and payload types. No server imports here.
import type { Brand } from '@/lib/types';
import type { ProductExtras } from '@/lib/product-extras-shared';
import type { StockSummary } from '@/lib/specs';

/** Brand views. Each single view (WESTLA, WONDERWOOD, GENERAL) shows only its own non-promo brand; BOTH is all three non-promo; PROMO is the dedicated Promotions clearance pool. */
export const BRAND_VIEWS = ['WESTLA', 'WONDERWOOD', 'BOTH', 'GENERAL', 'PROMO'] as const;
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

/** The lower-case address word for a brand (`?brand=vesla`): never the stored enum name. `parseBrand` reads both back. */
export function brandSlug(brand: Brand): string {
  return brand === 'WESTLA' ? 'vesla' : brand === 'WONDERWOOD' ? 'wonderwud' : 'general';
}

/** The same for a catalogue view: "all" for All brands, "promotions" for Promotions. */
export const viewSlug = (view: BrandView): string => (view === 'BOTH' ? 'all' : view === 'PROMO' ? 'promotions' : brandSlug(view));

/** Display name for a stored (or typed) brand. Unknown text is returned unchanged rather than hidden. */
export function formatBrandLabel(brand: Brand | string | null | undefined): string {
  const parsed = parseBrand(brand);
  return parsed ? BRAND_DISPLAY[parsed].name : (brand ?? '');
}

/** Labels for the five catalogue views (the brand pool a salesperson or customer is looking at). */
export const BRAND_VIEW_LABEL: Record<BrandView, string> = {
  WESTLA: BRAND_DISPLAY.WESTLA.name,
  WONDERWOOD: BRAND_DISPLAY.WONDERWOOD.name,
  BOTH: 'All brands',
  GENERAL: 'General',
  PROMO: 'Promotions',
};

/** The brand switcher on Home and the catalogue: one order, one set of labels. */
export const BRAND_SWITCH_ITEMS: readonly { view: BrandView; dot?: string }[] = [
  { view: 'BOTH' },
  { view: 'WESTLA', dot: 'bg-brand-vesla' },
  { view: 'WONDERWOOD', dot: 'bg-brand-wonderwud' },
  { view: 'GENERAL', dot: 'bg-brand-general' },
];

/** Optional 4th collection tab appended beside General whenever Promotions is live and has models. */
export const BRAND_SWITCH_PROMO: { view: 'PROMO'; dot: string } = { view: 'PROMO', dot: 'bg-brand-promo' };

/**
 * The only screens that wear a brand palette: the catalogue and product pages (`/catalogue`, `/products/*`, `/p/*`).
 * Home, customers, orders, admin, team, account and the sign-in doors always stay on the app palette.
 */
export function isBrandThemedPath(pathname: string): boolean {
  return pathname === '/catalogue' || ['/catalogue/', '/products/', '/p/'].some((p) => pathname.startsWith(p));
}

/** Which colour theme a catalogue view uses. */
export function themeForView(view: BrandView): BrandTheme {
  return view === 'WESTLA' ? 'vesla' : view === 'WONDERWOOD' ? 'wonderwud' : 'default';
}

/** Home hero copy for a catalogue view. `tagline` only where it adds something the headline does not say. */
export const BRAND_VIEW_HERO: Record<BrandView, { badge: string; headline: string; tagline: string | null }> = {
  WESTLA: { badge: BRAND_DISPLAY.WESTLA.name, headline: 'Furniture for modern living', tagline: BRAND_DISPLAY.WESTLA.tagline },
  WONDERWOOD: { badge: BRAND_DISPLAY.WONDERWOOD.name, headline: 'Furniture with natural character', tagline: null },
  BOTH: { badge: BRAND_VIEW_LABEL.BOTH, headline: 'The INDFURN Collection', tagline: null },
  GENERAL: { badge: BRAND_DISPLAY.GENERAL.name, headline: 'The INDFURN Collection', tagline: null },
  PROMO: { badge: BRAND_VIEW_LABEL.PROMO, headline: 'Limited-stock clearance', tagline: 'Display floor and clearance stock' },
};

/**
 * THE one rule for which brands a catalogue view may show (every list, search, product page, count, kiosk and showcase goes
 * through it). A single brand shows ONLY that brand: nothing rides along. Only BOTH (All brands) shows all three.
 */
export function brandsForView(view: BrandView): Brand[] {
  switch (view) {
    case 'WESTLA':
      return ['WESTLA'];
    case 'WONDERWOOD':
      return ['WONDERWOOD'];
    case 'GENERAL':
      return ['GENERAL'];
    default:
      return ['WESTLA', 'WONDERWOOD', 'GENERAL'];
  }
}

/** Accepts the stored values and the new spellings (?brand=vesla, ?brand=promotions work), plus BOTH and "all". */
export function parseBrandView(value: unknown): BrandView | null {
  const v = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (v === 'BOTH' || v === 'ALL') return 'BOTH';
  if (v === 'PROMO' || v === 'PROMOTIONS' || v === 'PROMOTION') return 'PROMO';
  return parseBrand(v);
}

/** Stored shape in app_settings under `hero_banners`. Backward-compatible: each view accepts a legacy string path or string[]. */
export const HERO_BANNERS_KEY = 'hero_banners';
export const MAX_HERO_SLIDES = 6;
export const DEFAULT_BANNER_DELAY_MS = 4500;
export const MIN_BANNER_DELAY_MS = 2500;
export const MAX_BANNER_DELAY_MS = 10000;
/**
 * One banner: storage path, stored pixel size and the focal point (percent) that stays in view when a screen crops it.
 * `kind` is 'image' when omitted (every slide saved before videos). A video lives in the hero-videos bucket and carries a
 * WebP `posterPath` (product-images, same name rules as an image banner) so a phone never shows a black box while it loads.
 * `productSku` (optional): the product a tap opens, with its name when it was linked (`productLabel`, for the banner manager only).
 * It is a wish, not a right: each Home links it only when that person may open the product now, else the catalogue.
 */
export type HeroSlideMeta = { path: string; kind?: 'image' | 'video'; posterPath?: string; w: number; h: number; fx: number; fy: number; productSku?: string; productLabel?: string; linkTarget?: 'promotions' };
/** A product code as a slide may carry it (same characters as `SKU_RE` in lib/qr/payload.ts). */
export const HERO_PRODUCT_SKU_RE = /^[A-Z0-9][A-Z0-9._-]{1,49}$/;
export const HERO_PRODUCT_LABEL_MAX = 120;
/** Private bucket for banner videos (migration 012). product-images stays image-only. */
export const HERO_VIDEO_BUCKET = 'hero-videos';
/** Bucket limit. The browser checks it first and suggests compressing. */
export const HERO_VIDEO_MAX_BYTES = 25 * 1024 * 1024;
export const HERO_VIDEO_TYPES = ['video/mp4', 'video/webm'] as const;
/** Stored value. A bare string (or string[]) is the shape used before sizes were recorded. */
export type HeroBannerPaths = Partial<Record<BrandView, (string | HeroSlideMeta)[] | string>> & { delayMs?: number };
export type NormalizedHeroBanners = Record<BrandView, HeroSlideMeta[]> & { delayMs: number };

/** What is accepted at all: tall portrait (1:4) to ultra-wide (6:1), 100 to 12000 px. Anything outside is refused on upload and dropped on read. */
export const HERO_LIMITS = { minSide: 100, maxSide: 12000, minRatio: 0.25, maxRatio: 6 } as const;
/** Longest side of the stored WebP. The browser shrinks bigger photos to this and never enlarges small ones. */
export const HERO_RECOMMENDED = { w: 2400, h: 1350 } as const;

export type HeroBreakpoint = 'phone' | 'tablet' | 'desktop';
/**
 * The hero frame is fixed per screen size and never follows the photo, so every shape (portrait, square, panorama) sits
 * cleanly full-bleed (`object-cover`) around its saved focal point with zero blurred side wings, and Home never jumps.
 * Phone < 768 px, tablet 768 to 1279 px, desktop 1280 px and up.
 */
const FRAMES: Record<HeroBreakpoint, { aspect: number; minH: number; maxH: number; maxHUnit: 'vh' | 'px' }> = {
  // 16:9, the shape the banner studio exports: nothing is cropped, and New arrivals still shows on the first phone screen.
  phone: { aspect: 16 / 9, minH: 160, maxH: 52, maxHUnit: 'vh' },
  tablet: { aspect: 16 / 9, minH: 320, maxH: 56, maxHUnit: 'vh' },
  // Full-width architectural stage on dealer and marketing Homes, capped above the floating dock.
  desktop: { aspect: 16 / 9, minH: 420, maxH: 600, maxHUnit: 'px' },
};

/**
 * Desktop is a full-width stage whose height follows the screen: `share` of the viewport, within the frame's
 * `minH` and `maxH`, and never so tall that it and its bar reach the floating dock. `reserve` is everything else on that first
 * screen: top bar 57 + page padding 32 + the bar under the stage 79 + the dock's 92 + a little air.
 */
const DESKTOP_FIT = { share: 66, reserve: 264 } as const;

/** The hero frame for a screen size. Pure: server, client and the banner preview share it. */
export function heroFrame(bp: HeroBreakpoint): { aspect: number; minH: number; maxH: string; maxHUnit: 'vh' | 'px'; maxHValue: number } {
  const f = FRAMES[bp];
  return { aspect: f.aspect, minH: f.minH, maxH: `${f.maxH}${f.maxHUnit}`, maxHUnit: f.maxHUnit, maxHValue: f.maxH };
}

/** The stage height the real page gives a hero `width` px wide on a screen `viewportH` px tall (the banner preview draws exactly this). */
export function heroStageHeight(bp: HeroBreakpoint, width: number, viewportH: number): number {
  const f = FRAMES[bp];
  if (bp === 'desktop') {
    const room = viewportH - DESKTOP_FIT.reserve;
    return Math.max(Math.min(f.minH, room), Math.min((viewportH * DESKTOP_FIT.share) / 100, f.maxH, room));
  }
  const max = f.maxHUnit === 'vh' ? (viewportH * f.maxH) / 100 : f.maxH;
  return Math.min(max, Math.max(f.minH, width / f.aspect));
}

/**
 * CSS variables the hero stage reads: `--hero-ar-*`, `--hero-min-*`, `--hero-max-*` on phone and tablet, a height and floor on desktop.
 * `headroom`: what else sits above the stage on the desktop first screen (the dealer Home's firm name).
 */
export function heroFrameVars(headroom = 0): Record<string, string> {
  const { minH, maxH } = FRAMES.desktop;
  const room = `calc(100svh - ${DESKTOP_FIT.reserve + headroom}px)`;
  const out: Record<string, string> = {
    '--hero-h-desktop': `min(${DESKTOP_FIT.share}svh, ${maxH}px, ${room})`,
    '--hero-min-desktop': `min(${minH}px, ${room})`,
  };
  for (const bp of ['phone', 'tablet'] as const) {
    const f = FRAMES[bp];
    out[`--hero-ar-${bp}`] = String(f.aspect);
    out[`--hero-min-${bp}`] = `${f.minH}px`;
    out[`--hero-max-${bp}`] = `${f.maxH}${f.maxHUnit}`;
  }
  return out;
}

/** CSS object-position for a slide's focal point. */
export const focalPosition = (s: { fx: number; fy: number }) => `${s.fx}% ${s.fy}%`;

/** Storage path of an uploaded banner: `banners/<view>-<stamp>.webp` (a new name per upload, so cached copies never go stale). */
export const HERO_BANNER_PATH_RE = /^banners\/(westla|wonderwood|both|general|promo)-[a-z0-9]{4,16}\.webp$/;
/** Storage path of an uploaded banner video in hero-videos: `banners/<view>-<stamp>.mp4|webm`. */
export const HERO_VIDEO_PATH_RE = /^banners\/(westla|wonderwood|both|general|promo)-[a-z0-9]{4,16}\.(mp4|webm)$/;
/** Any stored slide path (image or video). */
export const isHeroSlidePath = (p: unknown): p is string => typeof p === 'string' && (HERO_BANNER_PATH_RE.test(p) || HERO_VIDEO_PATH_RE.test(p));

/** Which pool a stored banner was uploaded for, read from its file name (`banners/<view>-…`). */
export function bannerBrand(path: string): BrandView | undefined {
  const name = /^banners\/(westla|wonderwood|both|general|promo)-/.exec(path)?.[1];
  return name ? (name.toUpperCase() as BrandView) : undefined;
}

export function clampBannerDelay(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return DEFAULT_BANNER_DELAY_MS;
  return Math.round(Math.min(MAX_BANNER_DELAY_MS, Math.max(MIN_BANNER_DELAY_MS, n)));
}

/** A stored entry as a slide, or null when its path or numbers are not acceptable. */
function readHeroSlide(item: unknown): HeroSlideMeta | null {
  if (typeof item === 'string') return HERO_BANNER_PATH_RE.test(item) ? { path: item, w: 1600, h: 900, fx: 50, fy: 50 } : null;
  if (!item || typeof item !== 'object') return null;
  const { path, kind, posterPath, w, h, fx, fy, productSku, productLabel, linkTarget } = item as Record<string, unknown>;
  const int = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
  const { minSide, maxSide, minRatio, maxRatio } = HERO_LIMITS;
  const video = kind === 'video';
  if (kind !== undefined && kind !== 'image' && !video) return null;
  if (typeof path !== 'string' || !(video ? HERO_VIDEO_PATH_RE : HERO_BANNER_PATH_RE).test(path)) return null;
  if (!int(w, minSide, maxSide) || !int(h, minSide, maxSide) || !int(fx, 0, 100) || !int(fy, 0, 100)) return null;
  if (w / h < minRatio || w / h > maxRatio) return null;
  // A malformed link is dropped, never the slide.
  const link: Pick<HeroSlideMeta, 'productSku' | 'productLabel' | 'linkTarget'> = {};
  if (typeof productSku === 'string' && HERO_PRODUCT_SKU_RE.test(productSku)) {
    link.productSku = productSku;
    if (typeof productLabel === 'string' && productLabel.trim()) link.productLabel = productLabel.trim().slice(0, HERO_PRODUCT_LABEL_MAX);
  } else if (linkTarget === 'promotions') {
    link.linkTarget = 'promotions';
  }
  if (!video) return { path, w, h, fx, fy, ...link };
  const poster = typeof posterPath === 'string' && HERO_BANNER_PATH_RE.test(posterPath) ? posterPath : undefined;
  return { path, kind: 'video', ...(poster ? { posterPath: poster } : {}), w, h, fx, fy, ...link };
}

/** Normalizes both legacy single-string and array hero_banners entries, filtering out invalid/hostile paths. */
export function normalizeHeroBanners(raw: unknown): NormalizedHeroBanners {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out = {
    WESTLA: [] as HeroSlideMeta[],
    WONDERWOOD: [] as HeroSlideMeta[],
    BOTH: [] as HeroSlideMeta[],
    GENERAL: [] as HeroSlideMeta[],
    PROMO: [] as HeroSlideMeta[],
    delayMs: clampBannerDelay(obj.delayMs),
  } satisfies NormalizedHeroBanners;

  for (const view of BRAND_VIEWS) {
    const val = obj[view];
    const candidates = typeof val === 'string' ? [val] : Array.isArray(val) ? val : [];
    const unique: HeroSlideMeta[] = [];
    for (const item of candidates) {
      const slide = readHeroSlide(item);
      if (slide && !unique.some((u) => u.path === slide.path)) {
        unique.push(slide);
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

/**
 * The one price a dealer login is shown, decided by the database views (031). Which policy produced it, and from what,
 * never leaves the server. `taxIncluded`: true for MRP and SRP, false for prices quoted + GST.
 */
export type DisplayPrice = { amount: number; label: 'MRP' | 'SRP' | 'DP' | 'Price'; taxIncluded: boolean };

/** Present only for sales/admin. `dp` present only in 'dealer' mode. */
export type Price = { mrp: number; dp?: number };

export type Swatch = { name: string; hex: string | null; outOfStock?: boolean };

export type CatalogueCard = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  sub_brand: string | null;
  heroUrl: string | null;
  swatches: Swatch[];
  price?: Price;
  /** `specs.availability`, only when the product records one. "Out of stock" puts the veil and placard on the tile (`OutOfStockCardOverlay`). */
  availability?: string;
  /** Per-colour stock state across active variants (omitted when `'in_stock'`). */
  stockState?: StockSummary;
  /** The colour code in the photo, when the product would open on another one (`?color=`). */
  openColour?: string;
  /** "Added today", "Updated 2h ago": only for products changed in the last 7 days. */
  recency?: string;
  /** Anti-leak reference for this person and this product (`Ref · XXXXXX-YYYY`): every internal login except the owner, never the owner. */
  ref?: string;
  /** 068: present ONLY for Promotions clearance products; omitted on regular brand products. */
  isPromo?: boolean;
  /** 068: total remaining live promo pieces across active variants (staff only, omitted on regular products). */
  promoStockTotal?: number;
};

/**
 * Catalogue orders. `newest` = new arrivals (`created_at`, so a stock switch or an edit never moves a product to the top);
 * `updated` = recently changed (staff only); `name` = A to Z (with the letter strip); the two price orders only for a viewer whose
 * screen already shows a price (`parseCatalogueSort`), so a price-free screen can never be ordered by a price it does not see.
 */
export const CATALOGUE_SORTS = ['newest', 'updated', 'name', 'price-asc', 'price-desc'] as const;
export type CatalogueSort = (typeof CATALOGUE_SORTS)[number];
/** Under a brand's wordmark at the head of the catalogue. */
export const BRAND_TAGLINE: Partial<Record<string, string>> = { WESTLA: 'Vividly modern', WONDERWOOD: 'Natural character' };

export const SORT_LABEL: Record<CatalogueSort, string> = {
  newest: 'Newest',
  updated: 'Recently updated',
  name: 'Name: A to Z',
  'price-asc': 'Price: low to high',
  'price-desc': 'Price: high to low',
};
export const isPriceSort = (s: CatalogueSort) => s === 'price-asc' || s === 'price-desc';

/** What this screen may order by. `priced`: a price is on screen for this request; `updated`: the staff catalogue. */
export type SortAccess = { priced: boolean; updated: boolean };

/** The order an address asks for, cut to what this viewer may use (anything else is New arrivals). */
export function parseCatalogueSort(raw: unknown, access: SortAccess): CatalogueSort {
  if (raw === 'name') return 'name';
  if (raw === 'updated') return access.updated ? 'updated' : 'newest';
  if (raw === 'price-asc' || raw === 'price-desc') return access.priced ? raw : 'newest';
  return 'newest';
}

/** The orders offered on this screen, in menu order. */
export const sortChoices = (access: SortAccess): CatalogueSort[] => CATALOGUE_SORTS.filter((s) => (s === 'updated' ? access.updated : isPriceSort(s) ? access.priced : true));

/** One colour of the Colour filter: the name as most products spell it, its swatch and how many products in scope carry it. */
export type ColourOption = { name: string; hex: string | null; products: number };

/** `?colour=`: a colour name, trimmed and at most 40 characters; nothing else is read from it. */
export function parseColourParam(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const v = raw.replace(/\s+/g, ' ').trim().slice(0, 40);
  return v || undefined;
}

/** `?stock=in`: leave out products whose every colour is out of stock. */
export const parseStockParam = (raw: unknown): boolean => raw === 'in';

export const CATALOGUE_ALPHA = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z'] as const;
export const CATALOGUE_LETTERS = [...CATALOGUE_ALPHA, '#'] as const;
export type CatalogueLetter = (typeof CATALOGUE_LETTERS)[number];

/** Validates a single uppercase A–Z letter (or '#' for digits/symbols); anything else returns undefined. */
export function parseCatalogueLetter(value: unknown): CatalogueLetter | undefined {
  if (typeof value !== 'string') return undefined;
  const ch = value.trim().toUpperCase();
  if (ch === '#') return '#';
  return /^[A-Z]$/.test(ch) ? (ch as CatalogueLetter) : undefined;
}

/** Starting letter bucket for a product name ('A'–'Z', or '#' for digits/symbols). */
export function startingLetter(name: string): CatalogueLetter | null {
  const ch = name.trim().charAt(0).toUpperCase();
  if (!ch) return null;
  return ch >= 'A' && ch <= 'Z' ? (ch as CatalogueLetter) : '#';
}

/** Distinct available starting letters in canonical A–Z, # order. */
export function collectStartingLetters(rows: readonly { name: string }[]): CatalogueLetter[] {
  const present = new Set<CatalogueLetter>();
  for (const row of rows) {
    const ch = startingLetter(row.name);
    if (ch) present.add(ch);
  }
  return CATALOGUE_LETTERS.filter((l) => present.has(l));
}

/** Price-free summary of one shortlisted piece, kept in sessionStorage (never holds price fields). */
export type ShortlistItem = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  heroUrl: string | null;
  /** The colour that was on screen when it was picked, or chosen on the shortlist. */
  variantId?: string;
  /** Set once someone changes it; before that the quotation starts at the product's usual quantity. */
  qty?: number;
};

/** What the open shortlist shows for a piece, read for this viewer when it opens and never stored. `price` is absent without price rights. */
export type ShortlistDetail = {
  id: string;
  /** Where the quantity starts: the minimum order, else one carton, else one (B2B view); one otherwise. */
  startQty: number;
  colours: { id: string; name: string; hex: string | null; image: string | null; unavailable: boolean; price?: number; promoStock?: number }[];
};
export type ShortlistDetails = { basis: 'B2B' | 'MRP' | null; items: ShortlistDetail[] };

/** Full side-by-side product row returned by server getCompareProducts (strictly permission-projected). */
export type CompareProduct = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  sub_brand: string | null;
  categories: string[];
  pieces_per_set: number;
  heroUrl: string | null;
  swatches: Swatch[];
  specs: Record<string, string>;
  /** True once the product records real details (`hasDetailedSpecs`); otherwise only its availability is shown. */
  detailed: boolean;
  gst_rate?: number;
  price?: Price;
};

const DAY_MS = 86_400_000;
const indiaDay = (time: number) => Math.floor((time + 5.5 * 3_600_000) / DAY_MS);

/** How recently a product was added or changed, in words; nothing after 7 days. Calendar days are India's. */
export function recencyLabel(createdAt: string, updatedAt: string, now = Date.now()): string | undefined {
  const created = Date.parse(createdAt);
  const updated = Date.parse(updatedAt);
  if (!Number.isFinite(updated) || now - updated > 7 * DAY_MS) return undefined;
  // Not touched since the day it was added: it is new stock, not an edit.
  if (indiaDay(created) === indiaDay(updated)) {
    const days = indiaDay(now) - indiaDay(created);
    return days <= 0 ? 'Added today' : days === 1 ? 'Added yesterday' : `Added ${days}d ago`;
  }
  const minutes = Math.max(1, Math.floor((now - updated) / 60_000));
  if (minutes < 60) return `Updated ${minutes}m ago`;
  return minutes < 24 * 60 ? `Updated ${Math.floor(minutes / 60)}h ago` : `Updated ${Math.floor(minutes / (24 * 60))}d ago`;
}

export type DetailVariant = {
  id: string;
  variant_sku: string;
  color_name: string;
  color_hex: string | null;
  is_hero: boolean;
  images: string[]; // signed URLs, main angle first
  price?: Price;
  /** 068: live promo stock for this colour (staff only; omitted for non-promo products). */
  promoStock?: number;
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
  /** Anti-leak reference for this person and this product, present for every internal login except the owner. */
  ref?: string;
  /** Active variant UUIDs individually marked out of stock (`specs.out_of_stock_variants`), omitted when empty. */
  outOfStockVariantIds?: string[];
  /** 068: Promotions clearance flags (omitted on regular products). */
  isPromo?: boolean;
  promoDisplayFloor?: boolean;
  variants: DetailVariant[];
  /** Order quantities, made-to-order shades, video and guide (057). Absent when nothing is recorded. */
  extras?: ProductExtras;
};

export type SearchHit = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  thumbUrl: string | null;
  matchedVariant: string | null; // variant SKU when the hit came from a colour SKU/name
  /** The unified search only: whether it can be had, in words ("Made to order", "Unavailable"). */
  stock?: string;
  /** The unified search only, and only for a viewer who is shown prices right now. */
  price?: Price;
  /** 068: present ONLY when this hit belongs to the Promotions clearance catalogue. */
  isPromo?: boolean;
  /** Only when asked for (`/api/search?colours=1`, the claim picker): the product's active colours, price-free. */
  colours?: SearchColour[];
};

export type SearchColour = { variant_sku: string; color_name: string; color_hex: string | null; thumbUrl: string | null };

export type CategoryChip = { category: string; products: number };

/** Catalogue link for a category. `brand` keeps an explicitly chosen catalogue (?brand=) and `sort` keeps A–Z while changing category. */
export const categoryHref = (c: string, brand?: string, sort?: CatalogueSort) => {
  const sp = new URLSearchParams();
  if (brand) sp.set('brand', brand);
  sp.set('cat', c);
  if (sort === 'name') sp.set('sort', 'name');
  return `/catalogue?${sp.toString()}`;
};
