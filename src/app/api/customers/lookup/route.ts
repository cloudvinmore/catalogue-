import { NextResponse } from 'next/server';
import { authorizePermission } from '@/lib/auth/session';
import { findReturningCustomer } from '@/lib/customers';
import { lookupSchema } from '@/lib/validation/customer';
import { clientIp, rateLimit } from '@/lib/rate-limit';

const noStore = { 'Cache-Control': 'no-store' };

/**
 * Returning-visitor lookup (GSTIN first, then mobile). Sales/admin only. POST with a JSON body on purpose:
 * a customer's mobile or GSTIN must never travel in a URL.
 */
export async function POST(req: Request) {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.error.includes('session') ? 401 : 403, headers: noStore });

  const parsed = lookupSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400, headers: noStore });
  if (!rateLimit(`cust-lookup:${auth.profile.id}:${clientIp(req.headers)}`, 90, 60_000).ok) {
    return NextResponse.json({ error: 'Too many lookups. Wait a moment.' }, { status: 429, headers: noStore });
  }

  const match = await findReturningCustomer(parsed.data);
  return NextResponse.json({ match }, { headers: noStore });
}
