import { NextResponse } from 'next/server';
import { canAnswerStockChecks, pendingTabs } from '@/lib/auth/permissions';
import { authorize } from '@/lib/auth/session';
import { getPendingCounts } from '@/lib/pending';
import { INTERNAL_ROLES } from '@/lib/types';

export const dynamic = 'force-dynamic';

/** The live Pending badge. Numbers only, scoped to the caller by get_pending_verification_counts; never cached. */
export async function GET() {
  const auth = await authorize(INTERNAL_ROLES);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.error.includes('session') ? 401 : 403 });
  if (!pendingTabs(auth.profile).length && !canAnswerStockChecks(auth.profile)) return NextResponse.json({ error: 'You have no Pending list.' }, { status: 403 });
  return NextResponse.json(await getPendingCounts(auth.profile), { headers: { 'Cache-Control': 'private, no-store' } });
}
