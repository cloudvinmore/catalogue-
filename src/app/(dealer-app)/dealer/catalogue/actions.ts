'use server';

import { z } from 'zod';
import { CATALOGUE_LETTERS, CATALOGUE_SORTS } from '@/lib/catalogue-shared';
import { dealerListing, listDealerCatalogue, type DealerCard } from '@/lib/dealer/catalogue';
import { authorizeDealerViewer } from '@/lib/dealer/viewer';
import { DEALER_PAGE, type NextBatch } from '@/lib/load-more';
import { rateLimit } from '@/lib/rate-limit';
import { createClient } from '@/lib/supabase/server';

// Filters and a position only: whether prices are shown, and which, is decided on the server and in the dealer views.
const input = z.object({
  offset: z.number().int().min(1).max(10_000),
  limit: z.number().int().min(1).max(DEALER_PAGE),
  brand: z.string().max(40).optional(),
  q: z.string().max(200).optional(),
  category: z.string().max(200).optional(),
  sort: z.enum(CATALOGUE_SORTS).optional(),
  letter: z.enum(CATALOGUE_LETTERS).optional(),
  colour: z.string().max(40).optional(),
  stock: z.literal('in').optional(),
});

/** "Show more": the next slice of this dealer's own catalogue, read like the page reads it. */
export async function loadMoreDealerProducts(raw: z.input<typeof input>): Promise<NextBatch<DealerCard>> {
  const auth = await authorizeDealerViewer();
  if (!auth.ok) return { ok: false, error: auth.error };
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: 'Unable to load more products. Please reload the page.' };
  const { offset, limit, ...params } = parsed.data;

  // If loading more on `/dealer/promotions`, stay strictly inside promo items (never leak regular brands when paused/empty).
  if (params.brand === 'promotions' && (!auth.viewer.promoOpen || auth.viewer.promoCount === 0)) {
    return { ok: true, scope: 'promo-closed', items: [], hasMore: false, total: 0 };
  }

  // The order is cut again here: a price order only while this login is shown prices (never NO_PRICE or Hide prices).
  const { brand, promo, q, category, sort, letter, colour, inStock, scope } = dealerListing(auth.viewer, params);
  const { cards, hasMore, total } = await listDealerCatalogue(auth.viewer, { brand, promo, q, category: category || undefined, sort, letter, colour, inStock, limit, offset, withTotal: true });
  return { ok: true, scope, items: cards, hasMore, total };
}

const visibleInput = z.array(z.uuid()).max(12);

/** Which of these recently viewed product ids are still visible in this dealer's catalogue (price-free, fails closed). */
export async function dealerVisibleIds(raw: z.input<typeof visibleInput>): Promise<string[]> {
  const auth = await authorizeDealerViewer();
  if (!auth.ok) return [];
  const parsed = visibleInput.safeParse(raw);
  if (!parsed.success || !parsed.data.length) return [];
  if (!rateLimit(`dealer-recent:${auth.profileId}`, 60, 60_000).ok) return [];
  const ids = [...new Set(parsed.data)];
  const { data, error } = await (await createClient()).from('dealer_products').select('id').in('id', ids);
  if (error) return [];
  return ((data ?? []) as { id: string }[]).map((r) => r.id);
}
