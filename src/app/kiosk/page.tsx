import type { Metadata } from 'next';
import { requirePermission } from '@/lib/auth/session';
import { getKioskSlides } from '@/lib/kiosk';
import { KioskPlayer } from './kiosk-player';

export const metadata: Metadata = { title: 'Showroom Kiosk' };
export const dynamic = 'force-dynamic';

/**
 * Full-screen showroom display. Deliberately outside the (internal) layout: no top bar, dock, customer strip or prices, and no
 * 30-minute lock while it plays (a TV nobody touches). The lock is applied on the way out instead (KioskPlayer).
 * Signed-in staff with the catalogue only (middleware needs a session; this checks the account).
 */
export default async function KioskPage() {
  const profile = await requirePermission('view_catalogue');
  return <KioskPlayer userId={profile.id} slides={await getKioskSlides()} />;
}
