import { NextResponse, type NextRequest } from 'next/server';
import { authorizePermission } from '@/lib/auth/session';
import { searchClaimableOrders } from '@/lib/claims';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { claimSearchSchema } from '@/lib/validation/claim';

const noStore = { 'Cache-Control': 'private, no-store' };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

/**
 * Price-free delivered orders & items eligible for return/damage claims, one page at a time.
 * Anyone with `log_claims` (warehouse, sales, managers, owner). POST only (GET answers 405), so a mobile number or a customer
 * name typed into the search never lands in a URL, a log or browser history.
 */
export async function POST(req: NextRequest) {
  const auth = await authorizePermission('log_claims');
  if (!auth.ok) return fail(auth.error, auth.error.includes('session') ? 401 : 403);
  if (!rateLimit(`eligible-orders:${auth.profile.id}:${clientIp(req.headers)}`, 120, 60_000).ok) return fail('Too many requests. Wait a moment.', 429);

  const parsed = claimSearchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail('Check the search and try again.', 400);

  const { orders, nextCursor } = await searchClaimableOrders(parsed.data);
  return NextResponse.json({ ok: true, orders, nextCursor }, { headers: noStore });
}
