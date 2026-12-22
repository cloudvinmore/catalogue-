import { NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizePermission } from '@/lib/auth/session';
import { callerSummaries, listCustomers } from '@/lib/customers';
import { getVisitLocks } from '@/lib/visit-lock';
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

  const { rows } = await listCustomers({ q: parsed.data.q, limit: 8 });
  const ids = rows.map((r) => r.id);
  const [callers, locks] = await Promise.all([callerSummaries(ids), getVisitLocks(ids)]);
  return NextResponse.json(
    {
      results: rows.map((r) => ({
        id: r.id,
        name: r.full_name,
        business: r.business_name,
        mobile: r.mobile_number,
        visit_count: r.visit_count,
        last_visited_at: r.last_visited_at,
        segment: r.segment,
        gst_health_status: r.gst_health_status,
        openDraftId: callers.get(r.id)?.openDraft?.id ?? null,
        caller: callers.get(r.id) ?? null,
        lock: locks.get(r.id) ?? null,
      })),
    },
    { headers: noStore },
  );
}
