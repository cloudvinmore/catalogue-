'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { EMPLOYEE_CODE_RE, employeeEmail, normalizeEmployeeCode } from '@/lib/auth/employee';
import { isInternalRole } from '@/lib/auth/roles';
import { effectivePermissions, getHomeRouteForUser } from '@/lib/auth/permissions';
import { deactivateVisit } from '@/lib/customer-session';
import { OWNER_LOGIN_PATH, STAFF_LOGIN_PATH, parsePortal, roleAllowedInPortal } from '@/lib/auth/portal';
import type { UserRole } from '@/lib/types';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { accountLocked, clearFailures, recordFailure, signInKey } from '@/lib/auth/attempts';
import { getSessionProfile } from '@/lib/auth/session';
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

  const ip = clientIp(await headers());
  const limit = rateLimit(`signin:${ip}:${employee_code}`, 8, 10 * 60_000);
  if (!limit.ok) return { error: `Too many attempts. Try again in ${Math.ceil(limit.retryAfterSec / 60)} min.` };

  // Per account, whatever address the guesses come from. Unknown IDs are counted and locked the same way, so nothing is revealed.
  const key = signInKey(employee_code);
  const lock = await accountLocked(key);
  if (lock.locked) return { error: `Too many attempts. Try again in ${lock.retryAfterMin} min.` };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email: employeeEmail(employee_code), password });
  if (error || !data.user) {
    await recordFailure(key, ip);
    return { error: GENERIC_ERROR };
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, department, permissions, is_active, approval_status')
    .eq('id', data.user.id)
    .maybeSingle();

  // Active + approved internal account at the right door, else the same generic answer (the owner ID is never confirmed on /login).
  if (!profile || !profile.is_active || profile.approval_status !== 'APPROVED' || !isInternalRole(profile.role) || !roleAllowedInPortal(portal, profile.role)) {
    await supabase.auth.signOut();
    await recordFailure(key, ip);
    return { error: GENERIC_ERROR };
  }
  await clearFailures(key);

  await deactivateVisit(); // never inherit the previous person's active customer on a shared device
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
  const profile = await getSessionProfile();
  const supabase = await createClient();
  await supabase.auth.signOut();
  await deactivateVisit();
  redirect(profile?.role === 'super_admin' ? OWNER_LOGIN_PATH : STAFF_LOGIN_PATH);
}

/**
 * Idle lock (30 minutes) or "Lock now" (`reason: 'manual'`). Ends the visit and signs this device out only; the person's other
 * devices stay signed in. The owner is sent to the owner door (the owner app has no address bar), everyone else to /login.
 */
export async function lockSession(path: string, reason: LockReason = 'idle'): Promise<{ redirect: string }> {
  const profile = await getSessionProfile(); // read the role BEFORE signing out
  await deactivateVisit();
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: 'local' });
  return { redirect: lockTarget(profile?.role, typeof path === 'string' ? path : '/', reason === 'manual' ? 'manual' : 'idle') };
}
