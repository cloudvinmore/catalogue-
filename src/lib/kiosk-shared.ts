import type { BrandView } from '@/lib/catalogue-shared';
import type { Brand } from '@/lib/types';

// Showroom Kiosk (/kiosk). Client-safe. A kiosk slide carries pictures, specs and names only: nothing here is, or may become, a price.

/** This device only (showroom tablet / TV). On by default unless someone switches it off there. */
export const AUTO_KIOSK_KEY = 'indfurn_auto_kiosk';
export const AUTO_KIOSK_MS = 5 * 60 * 1000;
export const AUTO_KIOSK_CHANGE_EVENT = 'indfurn:auto-kiosk-change';
/** Where "Exit" goes after the kiosk started by itself (sessionStorage). */
export const KIOSK_RETURN_KEY = 'indfurn_kiosk_return';

export const KIOSK_SPEED_PRESETS = [3000, 5000, 8000] as const;
export type KioskSpeedMs = (typeof KIOSK_SPEED_PRESETS)[number];
export const DEFAULT_KIOSK_SPEED_MS: KioskSpeedMs = 3000;

export const KIOSK_BRAND_FILTERS = ['ALL', 'WESTLA', 'WONDERWOOD', 'GENERAL'] as const;
export type KioskBrandFilter = (typeof KIOSK_BRAND_FILTERS)[number];

export type KioskSpecHighlight = { label: string; value: string };

/** How long one product stays on the idle showcase. Slow on purpose: it is an ambient display, not a slideshow. */
export const SHOWCASE_DWELL_MS = 7000;

/** One complete product for the idle showcase: a real photo AND real details (the server drops anything thinner). No price field, ever. */
export type ShowcaseSlide = {
  key: string;
  name: string;
  brand: Brand;
  subBrand: string | null;
  category: string | null;
  /** One short line, price-free; null when the product only qualified on its specs. */
  description: string | null;
  url: string;
  colours: { name: string; hex: string | null }[];
  highlights: KioskSpecHighlight[];
};

/** The catalogue the screen is on right now (decided on the server) and its complete products. Empty slides = brand ambient screen. */
export type ShowcasePayload = { view: BrandView; slides: ShowcaseSlide[] };

export type KioskSlide =
  | {
      kind: 'banner';
      key: string;
      /** null = an All brands banner, which belongs to no single brand. */
      brand: Brand | null;
      url: string;
      media: 'image' | 'video';
      posterUrl: string | null;
      fx: number;
      fy: number;
    }
  | {
      kind: 'product';
      key: string;
      name: string;
      brand: Brand;
      subBrand: string | null;
      category: string | null;
      description: string | null;
      url: string;
      colours: { name: string; hex: string | null }[];
      highlights: KioskSpecHighlight[];
    };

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
