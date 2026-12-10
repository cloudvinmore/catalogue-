'use server';

import { z } from 'zod';
import { dealerListing, listDealerCatalogue, type DealerCard } from '@/lib/dealer/catalogue';
import { authorizeDealerViewer } from '@/lib/dealer/viewer';
import { DEALER_PAGE, type NextBatch } from '@/lib/load-more';

// Filters and a position only: whether prices are shown, and which, is decided on the server and in the dealer views.
const input = z.object({
  offset: z.number().int().min(1).max(10_000),
  limit: z.number().int().min(1).max(DEALER_PAGE),
  brand: z.string().max(40).optional(),
  q: z.string().max(200).optional(),
  category: z.string().max(200).optional(),
});

/** "Show more": the next slice of this dealer's own catalogue, read like the page reads it. */
export async function loadMoreDealerProducts(raw: z.input<typeof input>): Promise<NextBatch<DealerCard>> {
  const auth = await authorizeDealerViewer();
  if (!auth.ok) return { ok: false, error: auth.error };
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: 'Could not load more products. Reload the page.' };
  const { offset, limit, ...params } = parsed.data;

  const { brand, q, category, scope } = dealerListing(auth.viewer, params);
  const { cards, hasMore, total } = await listDealerCatalogue(auth.viewer, { brand, q, category: category || undefined, limit, offset, withTotal: true });
  return { ok: true, scope, items: cards, hasMore, total };
}
