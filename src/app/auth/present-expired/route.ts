import { redirect } from 'next/navigation';
import { lockSession } from '@/app/login/actions';
import { readSession } from '@/lib/auth/session';
import { clearPresentMode, getPresentMode } from '@/lib/present';

export const dynamic = 'force-dynamic';

/**
 * Where a presentation that ran past its 4 hours ends. A route handler because it must clear cookies and sign out. A genuine
 * cookie of THIS session that has expired signs the person out (this device only), so the staff screens never come back without
 * a sign-in. A forged, foreign or still-valid cookie signs nobody out: a link to this address cannot end anyone else's session.
 * The door and the "Session locked" message come from lockSession (the owner's own door for the owner, /login for everyone else).
 */
export async function GET() {
  const { profile } = await readSession();
  const present = profile ? await getPresentMode(profile.id) : null;
  if (present?.expired) {
    const { redirect: to } = await lockSession('/', 'manual');
    redirect(to);
  }
  // Not an expired presentation of this person's: drop a cookie that carries no authority, and go on to where they were.
  if (!present) await clearPresentMode();
  redirect(present ? '/catalogue' : '/');
}
