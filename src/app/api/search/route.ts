import { NextResponse, type NextRequest } from 'next/server';
import { authorize } from '@/lib/auth/session';
import { searchProducts } from '@/lib/catalogue';
import { rateLimit } from '@/lib/rate-limit';

/** Top-bar live search. Internal roles only; results never contain prices. */
export async function GET(req: NextRequest) {
  const auth = await authorize(['super_admin', 'sales_staff', 'warehouse_staff']);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: 401 });

  const limited = rateLimit(`search:${auth.profile.id}`, 120, 60_000);
  if (!limited.ok) return NextResponse.json({ hits: [] }, { status: 429 });

  const q = (req.nextUrl.searchParams.get('q') ?? '').slice(0, 60);
  const hits = await searchProducts(q);
  return NextResponse.json({ hits }, { headers: { 'Cache-Control': 'private, no-store' } });
}
