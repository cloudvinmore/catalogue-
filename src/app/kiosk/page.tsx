import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { refuseShowroom, requirePermission } from '@/lib/auth/session';
import { getViewer } from '@/lib/catalogue';
import { getKioskSlides } from '@/lib/kiosk';
import { readSlideshowFilter } from '@/lib/kiosk-cookie';
import { KioskPlayer } from './kiosk-player';

export const metadata: Metadata = { title: 'Showroom slideshow' };
export const dynamic = 'force-dynamic';

/**
 * Full-screen showroom display. Deliberately outside the (internal) layout: no top bar, dock,
 * customer strip, prices, or 30-minute lock while it plays (the lock is applied on exit).
 * Reads the signed HttpOnly filter cookie (bound to the user ID) and re-verifies role rights
 * and brand lock on every load and 30-minute refresh. Price-free for every role.
 */
export default async function KioskPage() {
  const profile = await requirePermission('view_catalogue');
  refuseShowroom(profile);
  const viewer = await getViewer();
  if (!viewer) redirect('/login');
  const savedFilter = await readSlideshowFilter(profile.id);
  const { slides, multiBrand } = await getKioskSlides(viewer, savedFilter);
  return <KioskPlayer userId={profile.id} slides={slides} multiBrand={multiBrand} />;
}
