import { NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizePermission } from '@/lib/auth/session';
import { customerSearchRows } from '@/lib/customers';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { authErrorStatus } from '@/lib/auth/messages';

const noStore = { 'Cache-Control': 'no-store' };
const Body = z.object({ q: z.string().trim().max(60) });

/** Small typeahead used by the visit form and "Who's calling?": name, business, mobile or GSTIN. Sales/admin only; never exposed to warehouse. */
export async function POST(req: Request) {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: authErrorStatus(auth.error), headers: noStore });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success || parsed.data.q.length < 2) return NextResponse.json({ results: [] }, { headers: noStore });
  if (!rateLimit(`cust-search:${auth.profile.id}:${clientIp(req.headers)}`, 90, 60_000).ok) return NextResponse.json({ error: 'Too many searches. Please wait a moment.' }, { status: 429, headers: noStore });

  return NextResponse.json({ results: await customerSearchRows({ q: parsed.data.q, limit: 8 }) }, { headers: noStore });
}
