import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getStaffCardRedirect, resolvePublicStaffCard } from '@/lib/staff-card';
import { scheduleStaffCardView } from '@/lib/staff-card-scans';
import { PublicCardView } from './card-view';

/*
 * The public face of a staff ID card. Anyone with a phone camera lands here, so it reads as a verification card and
 * nothing else: no links into the app, no sign-in, no install prompt (the root layout drops those for /id/*).
 * The card itself is `PublicCardView` (./card-view.tsx), also what /I/<TOKEN> renders.
 */

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: { absolute: 'Employee verification · INDFURN' } };

export default async function PublicStaffCardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token: rawToken } = await params;
  const token = rawToken.toLowerCase();
  const resolved = await resolvePublicStaffCard(token);
  if (!resolved) notFound();
  await scheduleStaffCardView(resolved);
  if (resolved.card.status === 'ACTIVE') {
    const target = await getStaffCardRedirect(token);
    if (target) redirect(target);
  }
  return <PublicCardView card={resolved.card} token={token} />;
}
