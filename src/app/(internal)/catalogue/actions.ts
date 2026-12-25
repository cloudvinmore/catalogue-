'use server';

import { z } from 'zod';
import { authorizePermission } from '@/lib/auth/session';
import { getCatalogueListing, getShortlistDetails, getViewer, listCatalogue } from '@/lib/catalogue';
import { getPromoCatalogueState } from '@/lib/promo';
import { CATALOGUE_LETTERS, CATALOGUE_SORTS, type CatalogueCard, type ShortlistDetails } from '@/lib/catalogue-shared';
import { CATALOGUE_PAGE, type NextBatch } from '@/lib/load-more';
import { isShowroomClosed } from '@/lib/auth/permissions';
import { MAX_SHORTLIST } from '@/lib/shortlist-storage';
import { SIGNED_OUT_ERROR } from '@/lib/auth/messages';

// Filters and a position only. Anything else a client sends (brand lock, segment, price flags) is dropped here.
const input = z.object({
  offset: z.number().int().min(1).max(10_000),
  limit: z.number().int().min(1).max(CATALOGUE_PAGE),
  q: z.string().max(200).optional(),
  category: z.string().max(200).optional(),
  sort: z.enum(CATALOGUE_SORTS).optional(),
  letter: z.enum(CATALOGUE_LETTERS).optional(),
  colour: z.string().max(40).optional(),
  stock: z.literal('in').optional(),
  brandParam: z.string().max(40).optional(),
});

/**
 * "Show more products": the next slice of the list `/catalogue` is showing, and nothing already on screen. The viewer, the brand
 * pool (visit and Present mode locks included) and the price columns are resolved again here, exactly as for the page.
 */
export async function loadMoreCatalogueProducts(raw: z.input<typeof input>): Promise<NextBatch<CatalogueCard>> {
  const auth = await authorizePermission('view_catalogue');
  if (!auth.ok) return auth;
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: 'Unable to load more products. Please reload the page.' };
  const { offset, limit, brandParam, q, category, sort, letter, colour, stock } = parsed.data;
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: SIGNED_OUT_ERROR };

  // If loading more on `/promotions`, stay strictly inside the promo pool (never fall back to regular brands if paused).
  if (brandParam === 'promotions') {
    if (viewer.present && viewer.present.brand !== 'PROMO') {
      return { ok: true, scope: 'promo-locked', items: [], hasMore: false, total: 0 };
    }
    const promo = await getPromoCatalogueState();
    if (!promo.live) return { ok: true, scope: 'promo-closed', items: [], hasMore: false, total: 0 };
  }

  // The order is cut to what this viewer may use again here (a price order needs a price on this request).
  const listing = await getCatalogueListing(viewer, { brand: brandParam, q, category, sort, letter, colour, stock });
  const { cards, hasMore, total } = await listCatalogue(viewer, { view: listing.listView, q: listing.q, category: listing.category, sort: listing.sort, letter: listing.letter, colour: listing.colour, inStock: listing.inStock, limit, offset, withTotal: true });
  return { ok: true, scope: listing.scope, items: cards, hasMore, total };
}

/** Colours, stock and prices (this viewer's own) for the shortlist, read when it opens. Product ids only come in. */
export async function loadShortlistDetails(ids: string[]): Promise<{ ok: true; data: ShortlistDetails } | { ok: false; error: string }> {
  const auth = await authorizePermission('view_catalogue');
  if (!auth.ok) return auth;
  const parsed = z.array(z.uuid()).min(1).max(MAX_SHORTLIST).safeParse(ids);
  const viewer = parsed.success && !isShowroomClosed(auth.profile) ? await getViewer() : null;
  if (!parsed.success || !viewer || viewer.present) return { ok: false, error: 'Unable to load the shortlist. Please try again.' };
  return { ok: true, data: await getShortlistDetails(viewer, parsed.data) };
}
