import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { authorizePermission } from '@/lib/auth/session';
import { closestProductIds, getViewer, lockedBrands, searchProducts } from '@/lib/catalogue';
import { rateLimit } from '@/lib/rate-limit';
import { authErrorStatus } from '@/lib/auth/messages';

export const dynamic = 'force-dynamic';

/**
 * The live search behind the top bar and Home, and the claim form's product picker (`colours=1` adds each product's colours).
 * Needs view_catalogue. `GET` never contains prices; `POST` (the app's one search) adds availability and the price this person is
 * shown right now, decided by `getViewer` and checked by `guardPricePayload` like every other product payload. While a customer visit is open or a
 * screen is presenting, only products of the locked catalogue (that visit's brand, or Present mode's) come back, and the colour
 * list (a claim-form feature) is not offered.
 *
 * The app's search uses POST: what someone types into a box that also finds customers can be a name, a mobile or a GSTIN, and
 * must never sit in a URL or a request log. The term is never logged here either.
 */
async function search(q: string, { colours = false, limit = 8, facts = false }: { colours?: boolean; limit?: number; facts?: boolean }) {
  const auth = await authorizePermission('view_catalogue');
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: authErrorStatus(auth.error) });

  const limited = rateLimit(`search:${auth.profile.id}`, 120, 60_000);
  if (!limited.ok) return NextResponse.json({ hits: [] }, { status: 429 });

  const viewer = await getViewer();
  const brands = lockedBrands(viewer);
  const term = q.slice(0, 60);
  const opts = { colours: !brands && colours, ...(brands ? { brands } : {}), ...(facts && viewer ? { facts: viewer } : {}) };
  let hits = await searchProducts(term, limit, opts);
  // Nothing at all: the closest spellings, from the same brands. `closest` tells the screen to say so (and never to auto-open one).
  let closest = false;
  if (!hits.length) {
    const ids = await closestProductIds(auth.profile.id, term, 8, brands ?? null);
    if (ids.length) {
      hits = await searchProducts(term, 8, { ...opts, ids });
      closest = hits.length > 0;
    }
  }
  return NextResponse.json({ hits, ...(closest ? { closest } : {}) }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function GET(req: NextRequest) {
  return search(req.nextUrl.searchParams.get('q') ?? '', { colours: req.nextUrl.searchParams.get('colours') === '1' });
}

const Body = z.object({ q: z.string().max(60), more: z.boolean().optional() });

export async function POST(req: NextRequest) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Unable to process this request. Please try again.' }, { status: 400 });
  return search(parsed.data.q, { limit: parsed.data.more ? 24 : 8, facts: true });
}
