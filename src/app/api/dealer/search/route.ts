import { NextResponse, type NextRequest } from 'next/server';
import { closestDealerProductIds, searchDealerProducts } from '@/lib/dealer/catalogue';
import { authorizeDealerViewer } from '@/lib/dealer/viewer';
import { rateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'private, no-store' };

/** The dealer scanner's typed lookup. Only this firm's catalogue, and never a price. */
export async function GET(req: NextRequest) {
  const auth = await authorizeDealerViewer();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });

  const limited = rateLimit(`dealer-search:${auth.profileId}`, 60, 60_000);
  if (!limited.ok) return NextResponse.json({ hits: [] }, { status: 429, headers });

  const q = (req.nextUrl.searchParams.get('q') ?? '').slice(0, 60);
  let hits = await searchDealerProducts(q);
  // Nothing at all: the closest spellings in this firm's catalogue. `closest` tells the screen to say so (and never to auto-pick one).
  let closest = false;
  if (!hits.length) {
    const ids = await closestDealerProductIds(auth.profileId, q);
    if (ids.length) {
      hits = await searchDealerProducts(q, 8, ids);
      closest = hits.length > 0;
    }
  }
  return NextResponse.json({ hits, ...(closest ? { closest } : {}) }, { headers });
}
