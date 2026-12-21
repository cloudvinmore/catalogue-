'use server';

import { z } from 'zod';
import { authorizePermission } from '@/lib/auth/session';
import { getCatalogueListing, getViewer, listCatalogue } from '@/lib/catalogue';
import { CATALOGUE_LETTERS, type CatalogueCard } from '@/lib/catalogue-shared';
import { CATALOGUE_PAGE, type NextBatch } from '@/lib/load-more';

// Filters and a position only. Anything else a client sends (brand lock, segment, price flags) is dropped here.
const input = z.object({
  offset: z.number().int().min(1).max(10_000),
  limit: z.number().int().min(1).max(CATALOGUE_PAGE),
  q: z.string().max(200).optional(),
  category: z.string().max(200).optional(),
  sort: z.enum(['newest', 'name']).optional(),
  letter: z.enum(CATALOGUE_LETTERS).optional(),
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
  if (!parsed.success) return { ok: false, error: 'Could not load more products. Reload the page.' };
  const { offset, limit, brandParam, q, category, sort, letter } = parsed.data;
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: 'Your session has ended. Sign in again.' };

  const listing = await getCatalogueListing(viewer, { brand: brandParam, q, category, sort, letter });
  const { cards, hasMore, total } = await listCatalogue(viewer, { view: listing.listView, q: listing.q, category: listing.category, sort: listing.sort, letter: listing.letter, limit, offset, withTotal: true });
  return { ok: true, scope: listing.scope, items: cards, hasMore, total };
}
