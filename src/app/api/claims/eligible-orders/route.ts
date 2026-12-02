import { NextResponse, type NextRequest } from 'next/server';
import { UUID_RE } from '@/lib/api-utils';
import { authorizePermission } from '@/lib/auth/session';
import { listClaimableOrders } from '@/lib/claims';
import { clientIp, rateLimit } from '@/lib/rate-limit';

const noStore = { 'Cache-Control': 'private, no-store' };

/**
 * Price-free delivered orders & items eligible for return/damage claims.
 * Accessible to anyone with `log_claims` (warehouse, sales, managers, owner).
 */
export async function GET(req: NextRequest) {
  const auth = await authorizePermission('log_claims');
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.error.includes('session') ? 401 : 403, headers: noStore });
  }

  if (!rateLimit(`eligible-orders:${auth.profile.id}:${clientIp(req.headers)}`, 120, 60_000).ok) {
    return NextResponse.json({ ok: false, error: 'Too many requests. Wait a moment.' }, { status: 429, headers: noStore });
  }

  const sp = req.nextUrl.searchParams;
  const rawCustomerId = sp.get('customerId')?.trim() || '';
  if (rawCustomerId && !UUID_RE.test(rawCustomerId)) {
    return NextResponse.json({ ok: false, error: 'Invalid customer filter.' }, { status: 400, headers: noStore });
  }
  const q = (sp.get('q') ?? '').trim().slice(0, 60);
  const sku = (sp.get('sku') ?? '').trim().slice(0, 50);

  const orders = await listClaimableOrders({
    customerId: rawCustomerId || null,
    q: q || null,
    sku: sku || null,
  });

  return NextResponse.json({ ok: true, orders }, { headers: noStore });
}
