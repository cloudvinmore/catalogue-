import { z } from 'zod';
import type { BrandView } from '@/lib/catalogue-shared';
import type { Brand } from '@/lib/types';

// Showroom slideshow (/kiosk) & idle showcase. Client-safe.
// Slides carry pictures, specs and names only: nothing here is, or may become, a price.

/** This device only (showroom tablet / TV). On by default unless someone switches it off there. */
export const AUTO_KIOSK_KEY = 'indfurn_auto_kiosk';
export const AUTO_KIOSK_MS = 5 * 60 * 1000;
export const AUTO_KIOSK_CHANGE_EVENT = 'indfurn:auto-kiosk-change';
/** Where "Exit" goes after the slideshow started (sessionStorage). */
export const KIOSK_RETURN_KEY = 'indfurn_kiosk_return';

export const KIOSK_SPEED_PRESETS = [3000, 5000, 8000] as const;
export type KioskSpeedMs = (typeof KIOSK_SPEED_PRESETS)[number];
export const DEFAULT_KIOSK_SPEED_MS: KioskSpeedMs = 3000;

export const KIOSK_BRAND_FILTERS = ['ALL', 'WESTLA', 'WONDERWOOD', 'GENERAL'] as const;
export type KioskBrandFilter = (typeof KIOSK_BRAND_FILTERS)[number];

/** In-stock availability statuses accepted by the slideshow filter. Out of stock never plays. */
export const SLIDESHOW_AVAILABILITY = ['Ready stock', 'Limited stock', 'Made to order'] as const;
export type SlideshowAvailability = (typeof SLIDESHOW_AVAILABILITY)[number];

/** Signed HttpOnly cookie holding the active slideshow filter, bound to the signed-in user ID. */
export const SLIDESHOW_FILTER_COOKIE = 'indfurn_slideshow_filter';
export const SLIDESHOW_COOKIE_MAX_AGE_S = 12 * 60 * 60;

/** Raised from 48 to 200 after applying active filters before capping. */
export const SLIDESHOW_MAX_SLIDES = 200;
export const SLIDESHOW_RECENT_DAYS = 30;

/** Stored colour names that say nothing useful ("Standard", "NA", "Default", etc.). Never offered in the Colour filter. */
export const GENERIC_COLOUR_RE =
  /^(default|standard|std|na|n\/a|none|null|undefined|nil|colou?r|colou?rs|as shown|as per image|as in image|multi|multicolou?r|-+|\.+)$/i;

/** Internal / price / admin tag patterns that must never surface as public slideshow filters. */
const INTERNAL_TAG_RE =
  /(?:^|[-_\s:])(price|prices|mrp|dp|gst|cost|rate|rates|tariff|tbc|todo|temp|test|draft|pending|internal|note|notes|fix|check|review|dup|duplicate|hidden|oos|wrong|old|delete|remove|sample|placeholder)(?:$|[-_\s:])|₹|\b(?:rs|inr)\.?\s*\d/i;

/** True when a stored photo path is a real image file (not empty or a stand-in). */
export function isRealImagePath(path: unknown): path is string {
  if (typeof path !== 'string') return false;
  const p = path.trim();
  if (!p || /placeholder|no[-_ ]?image|dummy|coming[-_ ]?soon/i.test(p)) return false;
  return /\.(webp|jpe?g|png|avif|gif)$/i.test(p);
}

/** True when a colour name describes a real finish (not blank or generic like "Standard"). */
export function isRealColourName(name: string | null | undefined): boolean {
  const clean = (name ?? '').replace(/\s+/g, ' ').trim();
  return clean.length > 0 && !GENERIC_COLOUR_RE.test(clean);
}

/** Normalizes a colour label for case-insensitive matching. */
export function normalizeColourKey(name: string): string {
  return name.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** True when a product tag is a genuine buyer-facing descriptor (never an internal note or price flag). */
export function isPublicSlideshowTag(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const tag = raw.replace(/\s+/g, ' ').trim();
  if (tag.length < 2 || tag.length > 32) return false;
  if (INTERNAL_TAG_RE.test(tag)) return false;
  if (tag.split(' ').length > 3) return false;
  if (/[:;!?()[\]{}]/.test(tag)) return false;
  return true;
}

const mrpBoundSchema = z
  .preprocess((v) => {
    if (v === '' || v === null || v === undefined) return null;
    if (typeof v === 'string') {
      const cleaned = v.replace(/,/g, '').trim();
      if (!cleaned) return null;
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : v;
    }
    return v;
  }, z.number().finite().nonnegative().max(100_000_000).nullable())
  .optional();

/**
 * ONE shared Zod schema for slideshow filter options, live count, cookie persistence, and /kiosk playback.
 * MRP bounds may arrive from a priced viewer; the server resolver drops the `mrp` key completely before any
 * query whenever `getViewer().priced` is false.
 */
export const slideshowFilterSchema = z.object({
  brand: z.enum(KIOSK_BRAND_FILTERS).default('ALL'),
  categories: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  colour: z
    .preprocess((v) => {
      if (typeof v !== 'string') return null;
      const clean = v.replace(/\s+/g, ' ').trim();
      return clean ? clean : null;
    }, z.string().min(1).max(60).nullable())
    .default(null),
  availability: z.array(z.enum(SLIDESHOW_AVAILABILITY)).max(3).default([]),
  recentlyAdded: z.boolean().default(false),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  mrp: z
    .object({
      min: mrpBoundSchema,
      max: mrpBoundSchema,
    })
    .optional(),
});

export type SlideshowFilter = z.infer<typeof slideshowFilterSchema>;

export const DEFAULT_SLIDESHOW_FILTER: SlideshowFilter = {
  brand: 'ALL',
  categories: [],
  colour: null,
  availability: [],
  recentlyAdded: false,
  tags: [],
};

export type SlideshowMrpRange = { min: number; max: number };

export type SlideshowPreviewPayload = {
  /** Exact number of slides that will play (capped at SLIDESHOW_MAX_SLIDES = 200). */
  total: number;
  /** True when the raw match count exceeded SLIDESHOW_MAX_SLIDES. */
  capped: boolean;
  /** Qualifying products inside the permitted (brand-locked) pool before user filters. */
  poolTotal: number;
  /** Non-null when locked to a single brand view by an active customer visit or Present lock. */
  lockedBrand: Exclude<KioskBrandFilter, 'ALL'> | null;
  brands: KioskBrandFilter[];
  categories: { value: string; count: number }[];
  colours: { name: string; hex: string | null; count: number }[];
  availability: { value: SlideshowAvailability; count: number }[];
  /** True strictly when 0 < recentCount < poolTotal so the toggle genuinely narrows the pool. */
  recentAvailable: boolean;
  recentCount: number;
  tags: { value: string; count: number }[];
  /**
   * Present ONLY when `getViewer().priced` is true and the pool has priced products.
   * Completely omitted (no `mrp` key at all) when unpriced.
   */
  mrp?: SlideshowMrpRange;
};

export type KioskSpecHighlight = { label: string; value: string };

/** How long one product stays on the idle showcase. Slow on purpose: it is an ambient display, not a slideshow. */
export const SHOWCASE_DWELL_MS = 7000;

/** One qualifying product for the slideshow and the idle showcase. No price field, ever. */
export type ShowcaseSlide = {
  key: string;
  name: string;
  brand: Brand;
  subBrand: string | null;
  category: string | null;
  /** One short line, price-free; null when none is recorded. */
  description: string | null;
  url: string;
  colours: { name: string; hex: string | null }[];
  highlights: KioskSpecHighlight[];
};

/** The catalogue the screen is on right now (decided on the server) and its products. Empty slides = brand ambient screen. */
export type ShowcasePayload = { view: BrandView; slides: ShowcaseSlide[] };

export function formatSlideshowCount(count: number): string {
  return `${count} ${count === 1 ? 'product' : 'products'}`;
}

export function autoKioskOn(): boolean {
  try {
    return localStorage.getItem(AUTO_KIOSK_KEY) !== '0';
  } catch {
    return false; // storage blocked: stays off
  }
}

export function setAutoKiosk(on: boolean): void {
  try {
    localStorage.setItem(AUTO_KIOSK_KEY, on ? '1' : '0');
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(AUTO_KIOSK_CHANGE_EVENT));
  } catch {
    /* storage blocked */
  }
}
