import 'server-only';
import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';
import { authorizeDealer } from '@/lib/auth/session';
import type { PriceAccess } from '@/lib/price-guard';
import { getDealerContext, requireDealerReady } from './context';
import { pricesHidden } from './hide-prices';
import { DEALER_TERMS_VERSION, type DealerContext } from './shared';
import { dealerTraceCode } from './trace-code';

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
  /**
   * The login part of this login's catalogue reference (`trace-code.ts`), priced or not. A product screen prints it with the
   * product's four characters (`dealerProductRef`). It says nothing about prices: ask `showPrices` for that.
   */
  traceRef: string;
};

async function build(context: DealerContext): Promise<DealerViewer> {
  const [{ data, error }, hidden] = await Promise.all([
    // The label only, never a price: enough to know whether there is one.
    (await createClient()).from('dealer_products').select('price_label').not('price_label', 'is', null).limit(1),
    pricesHidden(),
  ]);
  if (error) console.error('[dealer] price check', error.message);
  const hasPrices = Boolean(data?.length);
  const showPrices = hasPrices && !hidden;
  return { context, hasPrices, hidden, showPrices, traceRef: dealerTraceCode(context.me.code) };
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
