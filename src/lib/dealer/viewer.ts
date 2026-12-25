import 'server-only';
import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';
import { authorizeDealer } from '@/lib/auth/session';
import type { PriceAccess } from '@/lib/price-guard';
import { getDealerContext, requireDealerReady } from './context';
import { pricesHidden } from './hide-prices';
import { DEALER_BRANDS, DEALER_TERMS_VERSION, type DealerContext } from './shared';
import { dealerTraceCode } from './trace-code';
import type { Brand } from '@/lib/types';

/**
 * The ONE place that decides whether a dealer request carries prices. It knows only "this login has a price" and "the
 * dealer is hiding it": which policy applies, and any markup, stay in the database (031).
 */
export type DealerViewer = {
  context: DealerContext;
  /** This login is shown some price (otherwise there is nothing to hide or reveal). */
  hasPrices: boolean;
  hidden: boolean;
  /** Select price columns and draw the watermark. */
  showPrices: boolean;
  /** Opaque display-tier label for the server-side catalogue "Show more" scope hash (empty when prices are off). */
  priceLabel: string;
  /**
   * Brands with at least one visible product for this firm (055), in DEALER_BRANDS order.
   * Falls back to `allowed_brands` if the shape RPC errors or migration 055 is not applied yet.
   */
  visibleBrands: Brand[];
  /** Opaque salted per-firm stamp for the catalogue "Show more" scope hash (`''` on error / pre-055). */
  catalogueStamp: string;
  /** 068: Promotions catalogue visibility for this dealer firm (never exposes raw inventory piece counts). */
  promoOpen: boolean;
  /** Number of visible in-stock promo models for this dealer (0 when disabled or none in stock). */
  promoCount: number;
  promoTitle: string;
  promoStartsAt: string | null;
  promoEndsAt: string | null;
  /** True ONLY when the Owner explicitly turned on dealer promo stock count visibility. */
  promoShowCount: boolean;
  /**
   * The login part of this login's catalogue reference (`trace-code.ts`), priced or not. A product screen prints it with the
   * product's four characters (`dealerProductRef`). It says nothing about prices: ask `showPrices` for that.
   */
  traceRef: string;
};

async function build(context: DealerContext): Promise<DealerViewer> {
  const supabase = await createClient();
  const [{ data, error }, { data: shape, error: shapeError }, hidden] = await Promise.all([
    // The label only, never a price: enough to know whether there is one.
    supabase.from('dealer_products').select('price_label').not('price_label', 'is', null).limit(1),
    supabase.rpc('my_dealer_catalogue_shape'),
    pricesHidden(),
  ]);
  if (error) console.error('[dealer] price check', error.message);
  if (shapeError && shapeError.code !== 'PGRST202') console.error('[dealer] catalogue shape', shapeError.message);
  const allowed = DEALER_BRANDS.map((b) => b.value).filter((b) => context.org.allowed_brands.includes(b));
  const shapeObj = !shapeError && shape && typeof shape === 'object' ? (shape as Record<string, unknown>) : null;
  const shapeBrands = Array.isArray(shapeObj?.brands) ? shapeObj.brands.filter((b): b is string => typeof b === 'string') : null;
  const visibleBrands = shapeBrands ? allowed.filter((b) => shapeBrands.includes(b)) : allowed;
  const catalogueStamp = typeof shapeObj?.stamp === 'string' ? shapeObj.stamp : '';
  const promoOpen = shapeObj?.promo_open === true;
  const promoCount = typeof shapeObj?.promo_count === 'number' && Number.isFinite(shapeObj.promo_count) ? Math.max(0, Math.floor(shapeObj.promo_count)) : 0;
  const promoTitle = typeof shapeObj?.promo_title === 'string' && shapeObj.promo_title.trim() ? shapeObj.promo_title.trim() : 'Promotions';
  const promoStartsAt = typeof shapeObj?.promo_starts_at === 'string' && shapeObj.promo_starts_at.trim() ? shapeObj.promo_starts_at.trim() : null;
  const promoEndsAt = typeof shapeObj?.promo_ends_at === 'string' && shapeObj.promo_ends_at.trim() ? shapeObj.promo_ends_at.trim() : null;
  const promoShowCount = shapeObj?.promo_show_count === true;
  const hasPrices = Boolean(data?.length);
  const showPrices = hasPrices && !hidden;
  const rawLabel = showPrices && typeof data?.[0]?.price_label === 'string' ? data[0].price_label : '';
  return {
    context,
    hasPrices,
    hidden,
    showPrices,
    priceLabel: rawLabel,
    visibleBrands,
    catalogueStamp,
    promoOpen,
    promoCount,
    promoTitle,
    promoStartsAt,
    promoEndsAt,
    promoShowCount,
    traceRef: dealerTraceCode(context.me.code),
  };
}

/** Pages. Null when the firm's access is not available (the layout says so). */
export const getDealerViewer = cache(async (): Promise<DealerViewer | null> => {
  const context = await requireDealerReady();
  return context ? build(context) : null;
});

/** Route handlers: never redirects. */
export async function authorizeDealerViewer(): Promise<{ ok: true; viewer: DealerViewer; profileId: string } | { ok: false; status: 401 | 403; error: string }> {
  const auth = await authorizeDealer();
  if (!auth.ok) return { ok: false, status: 401, error: auth.error };
  const context = await getDealerContext();
  if (!context || context.me.terms_version !== DEALER_TERMS_VERSION) return { ok: false, status: 403, error: 'Open the app and accept the terms first.' };
  return { ok: true, viewer: await build(context), profileId: auth.profile.id };
}

export const dealerPayloadAccess = (viewer: DealerViewer): PriceAccess => (viewer.showPrices ? 'display' : 'none');
