import { NextResponse } from 'next/server';
import { pendingTabs } from '@/lib/auth/permissions';
import { authorize } from '@/lib/auth/session';
import { staffBellCount } from '@/lib/notifications/inbox';
import { getPendingCounts } from '@/lib/pending';
import { INTERNAL_ROLES } from '@/lib/types';
import { authErrorStatus } from '@/lib/auth/messages';

export const dynamic = 'force-dynamic';

/** The live Pending badge and the Bell's number (`bell`). Numbers only, read with the caller's own session; never cached. */
export async function GET() {
  const auth = await authorize(INTERNAL_ROLES);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: authErrorStatus(auth.error) });
  if (!pendingTabs(auth.profile).length) return NextResponse.json({ error: 'You have no Pending list.' }, { status: 403 });
  const [counts, bell] = await Promise.all([getPendingCounts(auth.profile), staffBellCount(auth.profile)]);
  return NextResponse.json({ ...counts, bell }, { headers: { 'Cache-Control': 'private, no-store' } });
}
