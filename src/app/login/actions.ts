'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { endDeviceSession, readDeviceKey } from '@/lib/device/lock';
import { sharedTabletState } from '@/lib/device/shared-tablet';
import { passwordSignIn } from '@/lib/auth/password-sign-in';
import { EMPLOYEE_CODE_RE, employeeEmail, normalizeEmployeeCode } from '@/lib/auth/employee';
import { effectivePermissions, getHomeRouteForUser, getPostSignInRoute } from '@/lib/auth/permissions';
import { deactivateVisit } from '@/lib/customer-session';
import { releaseSessionVisits } from '@/lib/visit-lock';
import { clearPresentMode } from '@/lib/present';
import { OWNER_LOGIN_PATH, parsePortal, staffDoorFor } from '@/lib/auth/portal';
import type { UserRole } from '@/lib/types';
import { signInKey } from '@/lib/auth/attempts';
import { readSession } from '@/lib/auth/session';
import { lockTarget, type LockReason } from '@/lib/idle';
import { forgetPushOnThisBrowser } from '@/lib/notifications/subscriptions';

export type SignInState = { error?: string };

const SignIn = z.object({
  employee_code: z.string().transform(normalizeEmployeeCode).pipe(z.string().regex(EMPLOYEE_CODE_RE)),
  password: z.string().min(1).max(200),
  next: z.string().optional(),
  portal: z.string().optional(),
  device_hint: z.string().max(120).optional(),
});

/** The ONE failure message: wrong password, unknown ID, inactive or unapproved account, and wrong door all read the same. */
const GENERIC_ERROR = 'Employee ID or password is incorrect.';

export async function signIn(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const parsed = SignIn.safeParse({
    employee_code: formData.get('employee_code') ?? '',
    password: formData.get('password') ?? '',
    next: formData.get('next') ?? undefined,
    portal: formData.get('portal') ?? undefined,
    device_hint: typeof formData.get('device_hint') === 'string' ? formData.get('device_hint') : undefined,
  });
  if (!parsed.success) return { error: GENERIC_ERROR };
  const { employee_code, password, next, device_hint } = parsed.data;
  const portal = parsePortal(parsed.data.portal);

  const result = await passwordSignIn({
    code: employee_code,
    email: employeeEmail(employee_code),
    password,
    portal,
    attemptKey: signInKey(employee_code),
    genericError: GENERIC_ERROR,
    deviceHint: device_hint,
  });
  if (!result.ok) return { error: result.error };
  const { profile } = result;

  await deactivateVisit(); // never inherit the previous person's active customer on a shared device
  await clearPresentMode();
  const role = profile.role as UserRole;
  const who = { role, department: profile.department, permissions: effectivePermissions(role, profile.department, profile.permissions) };
  let target = getPostSignInRoute(who, next);
  if (portal === 'staff' && (target === '/admin' || target.startsWith('/admin/'))) target = getHomeRouteForUser(who);
  redirect(target);
}

/** An owner session on a shared showroom tablet: such a browser is never sent to the owner door. */
async function ownerOnSharedTablet(role: string | undefined): Promise<boolean> {
  return role === 'super_admin' && (await sharedTabletState(await readDeviceKey())) === true;
}

/**
 * The owner returns to the owner door (like Lock now), everyone else to the staff door, as does the owner on a shared
 * showroom tablet. The role is read from the session BEFORE it ends; nothing from the client decides the target, so staff
 * can never be sent to /owner/login.
 */
export async function signOut() {
  const { profile, deviceBlocked } = await readSession();
  // A blocked session cannot read its own role: the device check signs it out and picks the right door.
  if (deviceBlocked) redirect('/auth/device-check');
  const supabase = await createClient();
  await releaseSessionVisits(supabase); // before the session goes: a signed-out device holds no customer
  if (profile) await forgetPushOnThisBrowser(supabase, profile.id); // no alerts on a browser nobody is signed in to
  await endDeviceSession(supabase); // the device stays bound; only this session's row goes
  await supabase.auth.signOut();
  await deactivateVisit();
  await clearPresentMode();
  redirect(profile?.role === 'super_admin' && !(await ownerOnSharedTablet(profile.role)) ? OWNER_LOGIN_PATH : staffDoorFor(profile?.role));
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
  await releaseSessionVisits(supabase);
  await endDeviceSession(supabase);
  await supabase.auth.signOut({ scope: 'local' });
  return { redirect: lockTarget(profile?.role, typeof path === 'string' ? path : '/', reason === 'manual' ? 'manual' : 'idle', await ownerOnSharedTablet(profile?.role)) };
}
