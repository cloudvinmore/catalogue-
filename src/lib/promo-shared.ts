// Pure Promotions (Clearance / Promo Area) types, settings normalization, stock math, and routing helpers.
// Zero server imports: shared by Server Components, client components, and verification scripts.
import type { BrandView } from '@/lib/catalogue-shared';
import type { StockSummary } from '@/lib/specs';
import type { Brand } from '@/lib/types';

export const PROMO_SETTING_KEY = 'promo_catalogue' as const;

export const PROMO_DEDUCT_OPTIONS = ['draft', 'issued'] as const;
export type PromoDeductOn = (typeof PROMO_DEDUCT_OPTIONS)[number];

export type PromoSettings = {
  enabled: boolean;
  title: string;
  starts_at: string | null;
  ends_at: string | null;
  dealer_visible: boolean;
  show_dealer_promo_count: boolean;
  deduct_on: PromoDeductOn;
};

export const DEFAULT_PROMO_SETTINGS: PromoSettings = {
  enabled: true,
  title: 'Promotions',
  starts_at: null,
  ends_at: null,
  dealer_visible: true,
  show_dealer_promo_count: false,
  deduct_on: 'draft',
};

function parseIsoOrNull(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** Normalizes raw `app_settings.promo_catalogue` JSON into a safe PromoSettings object. */
export function normalizePromoSettings(raw: unknown): PromoSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...DEFAULT_PROMO_SETTINGS };
  const obj = raw as Record<string, unknown>;
  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_PROMO_SETTINGS.enabled;
  const rawTitle = typeof obj.title === 'string' ? obj.title.trim().slice(0, 60) : '';
  const title = rawTitle && !rawTitle.includes('₹') ? rawTitle : DEFAULT_PROMO_SETTINGS.title;
  const starts_at = parseIsoOrNull(obj.starts_at);
  const ends_at = parseIsoOrNull(obj.ends_at);
  const dealer_visible = typeof obj.dealer_visible === 'boolean' ? obj.dealer_visible : DEFAULT_PROMO_SETTINGS.dealer_visible;
  const show_dealer_promo_count =
    typeof obj.show_dealer_promo_count === 'boolean' ? obj.show_dealer_promo_count : DEFAULT_PROMO_SETTINGS.show_dealer_promo_count;
  const deduct_on: PromoDeductOn = obj.deduct_on === 'issued' ? 'issued' : 'draft';
  return { enabled, title, starts_at, ends_at, dealer_visible, show_dealer_promo_count, deduct_on };
}

/** True when `enabled` is on and `nowMs` falls within the optional `[starts_at, ends_at]` campaign window. */
export function isPromoWindowOpen(settings: PromoSettings, nowMs = Date.now()): boolean {
  if (!settings.enabled) return false;
  if (settings.starts_at) {
    const startMs = Date.parse(settings.starts_at);
    if (Number.isFinite(startMs) && nowMs < startMs) return false;
  }
  if (settings.ends_at) {
    const endMs = Date.parse(settings.ends_at);
    if (Number.isFinite(endMs) && nowMs > endMs) return false;
  }
  return true;
}

export const isPromoLiveForStaff = (settings: PromoSettings, nowMs = Date.now()): boolean => isPromoWindowOpen(settings, nowMs);

export const isPromoLiveForDealers = (settings: PromoSettings, nowMs = Date.now()): boolean =>
  settings.dealer_visible && isPromoWindowOpen(settings, nowMs);

export function promoCampaignStatus(settings: PromoSettings, nowMs = Date.now()): 'live' | 'scheduled' | 'ended' | 'paused' {
  if (!settings.enabled) return 'paused';
  if (settings.starts_at && nowMs < Date.parse(settings.starts_at)) return 'scheduled';
  if (settings.ends_at && nowMs > Date.parse(settings.ends_at)) return 'ended';
  return 'live';
}

const IST_SHORT_DATE = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });

/** Quiet campaign window line in IST (e.g., `"Active until 15 Jan"`, `"5 Jan – 15 Jan"`, `"Starts 5 Jan"`, or `null`). */
export function formatPromoWindow(startsAt: string | null, endsAt: string | null, nowMs = Date.now()): string | null {
  const sMs = startsAt ? Date.parse(startsAt) : Number.NaN;
  const eMs = endsAt ? Date.parse(endsAt) : Number.NaN;
  const hasStart = Number.isFinite(sMs);
  const hasEnd = Number.isFinite(eMs);
  if (!hasStart && !hasEnd) return null;
  if (hasStart && nowMs < sMs) return `Starts ${IST_SHORT_DATE.format(new Date(sMs))}`;
  if (hasEnd && nowMs > eMs) return `Ended ${IST_SHORT_DATE.format(new Date(eMs))}`;
  if (hasEnd && hasStart) return `${IST_SHORT_DATE.format(new Date(sMs))} – ${IST_SHORT_DATE.format(new Date(eMs))}`;
  if (hasEnd) return `Active until ${IST_SHORT_DATE.format(new Date(eMs))}`;
  return `Active since ${IST_SHORT_DATE.format(new Date(sMs))}`;
}

/** Pure dealer auto-hide sold-out filter: keeps only promo products that have at least one in-stock active colour. */
export function filterDealerPromoRows<
  T extends { is_promo?: boolean; availability?: string | null; variants: readonly { promo_in_stock?: boolean | null }[] },
>(rows: readonly T[]): T[] {
  return rows.filter((r) => {
    if (!r.is_promo) return false;
    if ((r.availability ?? '').trim().toLowerCase() === 'out of stock') return false;
    return r.variants.some((v) => v.promo_in_stock === true);
  });
}

/** Clamps a stored/unknown variant promo_stock to a safe non-negative integer. */
export function promoVariantStock(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

export type PromoStockState = {
  totalStock: number;
  soldOut: boolean;
  lowStock: boolean;
  outOfStockVariantIds: string[];
  summary: StockSummary;
};

/**
 * Pure stock-state calculation for a promo product across its active colour variants (staff / admin).
 * - `sum(promo_stock) === 0` (or no active variants) → `soldOut = true`, `summary = 'out_of_stock'`
 * - Some variants `> 0` and some `<= 0` → `soldOut = false`, `summary = 'partial'`, per-variant IDs listed in `outOfStockVariantIds`
 * - All active variants `> 0` → `soldOut = false`, `summary = 'in_stock'`
 */
export function promoProductStockState(variants: readonly { id: string; promo_stock?: number | null }[]): PromoStockState {
  if (variants.length === 0) {
    return { totalStock: 0, soldOut: true, lowStock: false, outOfStockVariantIds: [], summary: 'out_of_stock' };
  }
  let totalStock = 0;
  const outOfStockVariantIds: string[] = [];
  for (const v of variants) {
    const qty = promoVariantStock(v.promo_stock);
    totalStock += qty;
    if (qty <= 0) outOfStockVariantIds.push(v.id.toLowerCase());
  }
  const soldOut = totalStock === 0;
  const lowStock = totalStock > 0 && totalStock <= 2;
  const summary: StockSummary = soldOut ? 'out_of_stock' : outOfStockVariantIds.length > 0 ? 'partial' : 'in_stock';
  return { totalStock, soldOut, lowStock, outOfStockVariantIds, summary };
}

/** Short staff-facing stock label (`"6 left"`, `"1 left"`, `"Sold out"`). */
export function promoStockLabel(stock: number): string {
  const n = promoVariantStock(stock);
  return n <= 0 ? 'Sold out' : `${n} left`;
}

export type DealerPromoStockState = {
  inStock: boolean;
  soldOut: boolean;
  outOfStockVariantIds: string[];
  summary: StockSummary;
  /** Strictly omitted unless the Owner explicitly enabled `show_dealer_promo_count` AND Postgres returned integer counts. */
  visibleTotal?: number;
};

/**
 * Pure dealer-safe promo stock state.
 * Never invents or exposes raw inventory counts unless `showCount` is true AND every variant carries a numeric `promo_stock_visible`.
 */
export function dealerPromoStockState(
  variants: readonly { id: string; promo_in_stock?: boolean | null; promo_stock_visible?: number | null }[],
  showCount = false,
): DealerPromoStockState {
  if (variants.length === 0) {
    return { inStock: false, soldOut: true, outOfStockVariantIds: [], summary: 'out_of_stock' };
  }
  const outOfStockVariantIds: string[] = [];
  let anyInStock = false;
  let visibleSum = 0;
  let hasNumeric = false;
  for (const v of variants) {
    const ok = v.promo_in_stock === true;
    if (ok) anyInStock = true;
    else outOfStockVariantIds.push(v.id.toLowerCase());
    if (showCount && typeof v.promo_stock_visible === 'number' && Number.isFinite(v.promo_stock_visible)) {
      hasNumeric = true;
      visibleSum += Math.max(0, Math.floor(v.promo_stock_visible));
    }
  }
  const soldOut = !anyInStock;
  const summary: StockSummary = soldOut ? 'out_of_stock' : outOfStockVariantIds.length > 0 ? 'partial' : 'in_stock';
  return {
    inStock: anyInStock,
    soldOut,
    outOfStockVariantIds,
    summary,
    ...(showCount && hasNumeric ? { visibleTotal: visibleSum } : {}),
  };
}

/**
 * Pure pool-separation predicate mirrored by SQL queries & RPCs:
 * - `'PROMO'` includes ONLY `is_promo === true` (regardless of underlying brand)
 * - `'BOTH'` / `'WESTLA'` / `'WONDERWOOD'` / `'GENERAL'` exclude `is_promo === true` completely.
 */
export function filterCatalogueRows<T extends { brand: Brand; is_promo?: boolean }>(rows: readonly T[], view: BrandView): T[] {
  if (view === 'PROMO') return rows.filter((r) => r.is_promo === true);
  if (view === 'BOTH') return rows.filter((r) => !r.is_promo);
  return rows.filter((r) => !r.is_promo && r.brand === view);
}

/**
 * Pure banner tap routing resolver (staff & dealer):
 * - Explicit `productSku` (when visible in caller's scope) → product page
 * - `linkTarget === 'promotions'` (or slide uploaded under `PROMO` view) → `/promotions` or `/dealer/promotions` (only when promo is open!)
 * - Otherwise → regular brand catalogue (or undefined to keep hero default).
 */
export function resolveBannerSlideHref(opts: {
  audience: 'staff' | 'dealer';
  slideView?: BrandView;
  linkTarget?: 'promotions';
  productSku?: string;
  productName?: string;
  promoOpen: boolean;
  promoTitle?: string;
  dealerBrandCount?: number;
  fallbackBrand?: BrandView;
}): { href: string; label: string } | undefined {
  const { audience, slideView, linkTarget, productSku, productName, promoOpen, promoTitle = 'Promotions', dealerBrandCount = 1, fallbackBrand } = opts;
  if (productSku && productName) {
    const base = audience === 'dealer' ? '/dealer/p' : '/p';
    return { href: `${base}/${encodeURIComponent(productSku)}`, label: `View ${productName}` };
  }
  if ((linkTarget === 'promotions' || slideView === 'PROMO') && promoOpen) {
    const href = audience === 'dealer' ? '/dealer/promotions' : '/promotions';
    return { href, label: `Open ${promoTitle}` };
  }
  if (audience === 'dealer') {
    const brand = slideView && slideView !== 'BOTH' && slideView !== 'PROMO' ? slideView : fallbackBrand;
    if (!brand || brand === 'BOTH' || brand === 'PROMO' || dealerBrandCount < 2) return undefined;
    const slug = brand === 'WESTLA' ? 'vesla' : brand === 'WONDERWOOD' ? 'wonderwud' : 'general';
    const label = brand === 'WESTLA' ? 'VESLA' : brand === 'WONDERWOOD' ? 'Wonderwud' : 'General';
    return { href: `/dealer/catalogue?brand=${slug}`, label: `Open the ${label} catalogue` };
  }
  return undefined;
}

export type PromoLedgerReason = 'ORDER_ADD' | 'ORDER_QTY_CHANGE' | 'ORDER_REMOVE' | 'ORDER_CANCEL' | 'MANUAL_ADJUST' | 'BULK_IMPORT';

export type PromoLedgerEntry = {
  id: string;
  created_at: string;
  product_id: string;
  product_name: string;
  sku_code: string;
  variant_id: string;
  color_name: string;
  variant_sku: string;
  delta: number;
  balance_after: number;
  reason: PromoLedgerReason;
  order_id: string | null;
  order_number: string | null;
  actor_name: string | null;
  actor_code: string | null;
  note: string | null;
};

export const PROMO_REASON_LABEL: Record<PromoLedgerReason, string> = {
  ORDER_ADD: 'Reserved',
  ORDER_QTY_CHANGE: 'Qty updated',
  ORDER_REMOVE: 'Removed from draft',
  ORDER_CANCEL: 'Order cancelled',
  MANUAL_ADJUST: 'Manual update',
  BULK_IMPORT: 'Sheet import',
};
