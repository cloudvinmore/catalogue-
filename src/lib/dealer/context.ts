import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { requireDealer } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { DEALER_TERMS_VERSION, type DealerContext } from './shared';

/** The signed-in dealer's own firm, through their session. Null when the firm is not active. Cached per request. */
export const getDealerContext = cache(async (): Promise<DealerContext | null> => {
  const { data, error } = await (await createClient()).rpc('my_dealer_context');
  if (error) console.error('[dealer] context', error.message);
  return (data as DealerContext | null) ?? null;
});

/**
 * The signed-in dealer and their firm, read side by side. The firm is only what Postgres gives this session, and nothing of it is
 * used unless `requireDealer` lets the person through (it redirects otherwise).
 */
export async function requireDealerContext() {
  const reading = getDealerContext();
  reading.catch(() => undefined); // a redirect below leaves it unawaited
  const profile = await requireDealer();
  return { profile, context: await reading };
}

/**
 * For dealer pages behind the terms: a dealer who has not accepted the current wording is sent to /dealer/terms first.
 * Null = access is not available (the layout then shows that instead of the page).
 */
export async function requireDealerReady(): Promise<DealerContext | null> {
  const { context } = await requireDealerContext();
  if (context && context.me.terms_version !== DEALER_TERMS_VERSION) redirect('/dealer/terms');
  return context;
}
