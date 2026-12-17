import { NextResponse, type NextRequest } from 'next/server';
import { authorizePermission } from '@/lib/auth/session';
import { closestProductIds, getViewer, lockedBrands, searchProducts } from '@/lib/catalogue';
import { rateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/**
 * Top-bar live search, and the claim form's product picker (`colours=1` adds each product's colours). Needs view_catalogue;
 * results never contain prices (price-free views + assertPriceFree). While a customer visit is open or a screen is presenting,
 * only products of the locked catalogue (that visit's brand, or Present mode's) come back, and the colour list (a claim-form
 * feature) is not offered.
 */
export async function GET(req: NextRequest) {
  const auth = await authorizePermission('view_catalogue');
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.error.includes('session') ? 401 : 403 });

  const limited = rateLimit(`search:${auth.profile.id}`, 120, 60_000);
  if (!limited.ok) return NextResponse.json({ hits: [] }, { status: 429 });

  const brands = lockedBrands(await getViewer());
  const q = (req.nextUrl.searchParams.get('q') ?? '').slice(0, 60);
  const opts = { colours: !brands && req.nextUrl.searchParams.get('colours') === '1', ...(brands ? { brands } : {}) };
  let hits = await searchProducts(q, 8, opts);
  // Nothing at all: the closest spellings, from the same brands. `closest` tells the screen to say so (and never to auto-open one).
  let closest = false;
  if (!hits.length) {
    const ids = await closestProductIds(auth.profile.id, q, 8, brands ?? null);
    if (ids.length) {
      hits = await searchProducts(q, 8, { ...opts, ids });
      closest = hits.length > 0;
    }
  }
  return NextResponse.json({ hits, ...(closest ? { closest } : {}) }, { headers: { 'Cache-Control': 'private, no-store' } });
}
