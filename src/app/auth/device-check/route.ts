import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { readSession } from '@/lib/auth/session';
import { DEALER_LOGIN_PATH, OWNER_LOGIN_PATH, STAFF_LOGIN_PATH, staffDoorFor } from '@/lib/auth/portal';
import { isDealerRole } from '@/lib/auth/roles';
import { deactivateVisit } from '@/lib/customer-session';
import { clearPresentMode } from '@/lib/present';
import { sessionIdOf } from '@/lib/device/device-key';
import { deleteSession, logBlock, readDeviceKey } from '@/lib/device/lock';
import { sharedTabletState } from '@/lib/device/shared-tablet';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/**
 * Where a session the single-device lock refused is ended. A route handler because it must clear cookies. It acts ONLY on a
 * blocked session, so a link to this address cannot sign anyone else out. The role is read on the server before the sign-out
 * and picks the door: the owner goes to the owner door, dealers to the dealer door, everyone else to /login. Nothing from the request decides.
 */
export async function GET() {
  const { deviceBlocked } = await readSession();
  if (!deviceBlocked) redirect('/');

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  let door: string = STAFF_LOGIN_PATH;
  if (user) {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const sessionId = sessionIdOf(session?.access_token);
    const admin = createAdminClient();
    const [{ data: profile }, registered] = await Promise.all([
      // Service role: a blocked session cannot read its own profile.
      admin.from('profiles').select('role, employee_code').eq('id', user.id).maybeSingle(),
      sessionId ? admin.from('auth_device_sessions').select('session_id').eq('session_id', sessionId).maybeSingle() : null,
    ]);
    const dealer = isDealerRole(profile?.role);
    const cookie = await readDeviceKey();
    // Never the owner door on a shared showroom tablet.
    if (profile?.role === 'super_admin') door = (await sharedTabletState(cookie)) === true ? STAFF_LOGIN_PATH : OWNER_LOGIN_PATH;
    else if (dealer) door = DEALER_LOGIN_PATH;
    else door = staffDoorFor(profile?.role);
    await logBlock({
      profileId: user.id,
      employeeCode: profile?.employee_code ?? null,
      reason: !registered?.data ? 'unregistered_session' : cookie ? 'other_device' : 'no_key',
      portal: dealer ? 'dealer' : null,
      headers: await headers(),
    });
    if (sessionId) await deleteSession(sessionId);
  }
  await supabase.auth.signOut({ scope: 'local' });
  await deactivateVisit();
  await clearPresentMode();
  redirect(`${door}?device=blocked`);
}
