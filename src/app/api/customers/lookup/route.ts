import { NextResponse } from 'next/server';
import { authorizePermission } from '@/lib/auth/session';
import { callerSummaries, findReturningCustomer } from '@/lib/customers';
import { lookupSchema } from '@/lib/validation/customer';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { authErrorStatus } from '@/lib/auth/messages';

const noStore = { 'Cache-Control': 'no-store' };

/**
 * Returning-visitor lookup (GSTIN first, then mobile). Sales/admin only. POST with a JSON body on purpose:
 * a customer's mobile or GSTIN must never travel in a URL.
 */
export async function POST(req: Request) {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: authErrorStatus(auth.error), headers: noStore });

  const parsed = lookupSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Unable to process this request. Please try again.' }, { status: 400, headers: noStore });
  if (!rateLimit(`cust-lookup:${auth.profile.id}:${clientIp(req.headers)}`, 90, 60_000).ok) {
    return NextResponse.json({ error: 'Too many searches. Please wait a moment.' }, { status: 429, headers: noStore });
  }

  const match = await findReturningCustomer(parsed.data);
  // Phone-order card: open draft + last two documents (no money; empty without order access, RLS).
  const caller = match ? (await callerSummaries([match.id])).get(match.id) ?? null : null;
  return NextResponse.json({ match, caller }, { headers: noStore });
}
