import type { Metadata } from 'next';
import { refuseDigitalMarketing, requirePermission } from '@/lib/auth/session';
import { getViewer, lockedBrandView } from '@/lib/catalogue';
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
  refuseDigitalMarketing(profile);
  // Only the NAME of the locked catalogue is read here (an open customer visit); no customer, price or visit detail reaches the player.
  const locked = lockedBrandView(await getViewer());
  // A visit locked to one catalogue offers no brand buttons: the others would only show an empty screen.
  return <KioskPlayer userId={profile.id} slides={await getKioskSlides(locked)} brandChoice={!locked || locked === 'BOTH'} />;
}
