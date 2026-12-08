'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { SUPABASE_ANON_KEY, SUPABASE_URL, assertPublicEnv } from '@/lib/env';
import { admitSession, checkAndBindDevice, endDeviceSession, readDeviceKey } from '@/lib/device/lock';
import { EMPLOYEE_CODE_RE, employeeEmail, normalizeEmployeeCode } from '@/lib/auth/employee';
import { isInternalRole } from '@/lib/auth/roles';
import { effectivePermissions, getHomeRouteForUser } from '@/lib/auth/permissions';
import { deactivateVisit } from '@/lib/customer-session';
import { clearPresentMode } from '@/lib/present';
import { OWNER_LOGIN_PATH, STAFF_LOGIN_PATH, parsePortal, roleAllowedInPortal } from '@/lib/auth/portal';
import type { UserRole } from '@/lib/types';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { accountLocked, clearFailures, recordFailure, signInKey } from '@/lib/auth/attempts';
import { readSession } from '@/lib/auth/session';
import { lockTarget, type LockReason } from '@/lib/idle';
import { safeNextPath } from '@/lib/utils';

export type SignInState = { error?: string };

const SignIn = z.object({
  employee_code: z.string().transform(normalizeEmployeeCode).pipe(z.string().regex(EMPLOYEE_CODE_RE)),
  password: z.string().min(1).max(200),
  next: z.string().optional(),
  portal: z.string().optional(),
});

/** The ONE failure message: wrong password, unknown ID, inactive or unapproved account, and wrong door all read the same. */
const GENERIC_ERROR = 'Employee ID or password is incorrect.';

export async function signIn(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const parsed = SignIn.safeParse({
    employee_code: formData.get('employee_code') ?? '',
    password: formData.get('password') ?? '',
    next: formData.get('next') ?? undefined,
    portal: formData.get('portal') ?? undefined,
  });
  if (!parsed.success) return { error: GENERIC_ERROR };
  const { employee_code, password, next } = parsed.data;
  const portal = parsePortal(parsed.data.portal);

  const requestHeaders = await headers();
  const ip = clientIp(requestHeaders);
  const limit = rateLimit(`signin:${ip}:${employee_code}`, 8, 10 * 60_000);
  if (!limit.ok) return { error: `Too many attempts. Try again in ${Math.ceil(limit.retryAfterSec / 60)} min.` };

  // Per account, whatever address the guesses come from. Unknown IDs are counted and locked the same way, so nothing is revealed.
  const key = signInKey(employee_code);
  const lock = await accountLocked(key);
  if (lock.locked) return { error: `Too many attempts. Try again in ${lock.retryAfterMin} min.` };

  // The password is checked on a throwaway client that stores nothing: no sb- cookie exists until the door AND device
  // checks have passed.
  assertPublicEnv();
  const check = createSupabaseClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await check.auth.signInWithPassword({ email: employeeEmail(employee_code), password });
  if (error || !data.user || !data.session) {
    await recordFailure(key, ip);
    return { error: GENERIC_ERROR };
  }

  // Service role: while the device lock is enforced, a session that is not registered yet can read nothing.
  const { data: profile } = await createAdminClient()
    .from('profiles')
    .select('role, department, permissions, is_active, approval_status')
    .eq('id', data.user.id)
    .maybeSingle();

  // Active + approved internal account at the right door, else the same generic answer (the owner ID is never confirmed on /login).
  if (!profile || !profile.is_active || profile.approval_status !== 'APPROVED' || !isInternalRole(profile.role) || !roleAllowedInPortal(portal, profile.role)) {
    await check.auth.signOut({ scope: 'local' });
    await recordFailure(key, ip);
    return { error: GENERIC_ERROR };
  }

  // Single-device lock. A block is said only after a correct password, and is not counted by the account limiter.
  const device = await checkAndBindDevice({
    profileId: data.user.id,
    employeeCode: employee_code,
    portal,
    cookieValue: await readDeviceKey(),
    headers: requestHeaders,
  });
  if (!device.allowed) {
    await check.auth.signOut({ scope: 'local' });
    return { error: device.error };
  }
  const NO_SESSION = 'Could not start your session. Try again.';
  if (!(await admitSession(device, data.session.access_token, data.user.id))) {
    await check.auth.signOut({ scope: 'local' });
    return { error: NO_SESSION };
  }
  const supabase = await createClient();
  const { error: sessionError } = await supabase.auth.setSession({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
  if (sessionError) {
    await check.auth.signOut({ scope: 'local' });
    return { error: NO_SESSION };
  }
  await clearFailures(key);

  await deactivateVisit(); // never inherit the previous person's active customer on a shared device
  await clearPresentMode();
  const role = profile.role as UserRole;
  const home = getHomeRouteForUser({ role, permissions: effectivePermissions(role, profile.department, profile.permissions) });
  let target = next ? safeNextPath(next, home) : home;
  if (portal === 'staff' && (target === '/admin' || target.startsWith('/admin/'))) target = home;
  redirect(target);
}

/**
 * The owner returns to the owner door (like Lock now), everyone else to the staff door. The role is read from the
 * session BEFORE it ends; nothing from the client decides the target, so staff can never be sent to /owner/login.
 */
export async function signOut() {
  const { profile, deviceBlocked } = await readSession();
  // A blocked session cannot read its own role: the device check signs it out and picks the right door.
  if (deviceBlocked) redirect('/auth/device-check');
  const supabase = await createClient();
  await endDeviceSession(supabase); // the device stays bound; only this session's row goes
  await supabase.auth.signOut();
  await deactivateVisit();
  await clearPresentMode();
  redirect(profile?.role === 'super_admin' ? OWNER_LOGIN_PATH : STAFF_LOGIN_PATH);
}

/**
 * Idle lock (30 minutes) or "Lock now" (`reason: 'manual'`). Ends the visit and signs this device out only; the person's other
 * devices stay signed in. The owner is sent to the owner door (the owner app has no address bar), everyone else to /login.
 */
export async function lockSession(path: string, reason: LockReason = 'idle'): Promise<{ redirect: string }> {
  const { profile, deviceBlocked } = await readSession(); // read the role BEFORE signing out
  await deactivateVisit();
  await clearPresentMode();
  if (deviceBlocked) return { redirect: '/auth/device-check' };
  const supabase = await createClient();
  await endDeviceSession(supabase);
  await supabase.auth.signOut({ scope: 'local' });
  return { redirect: lockTarget(profile?.role, typeof path === 'string' ? path : '/', reason === 'manual' ? 'manual' : 'idle') };
}
