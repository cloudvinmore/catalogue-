import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { signMediaPaths } from '@/lib/storage-urls';
import { isDealerRole, isInternalRole } from '@/lib/auth/roles';
import { canAccess, canHandleReturnPickup, canManageStaffPhotos, effectivePermissions, getStartScreenForUser, isShowroomClosed, type Permission } from '@/lib/auth/permissions';
import type { SessionProfile, UserRole } from '@/lib/types';
import { hashDeviceKey } from '@/lib/device/device-key';
import { deviceLockDevBypass, readDeviceKey } from '@/lib/device/lock';

/** `sub` of an access token, unverified. */
function tokenSubject(token: string): string | null {
  try {
    const sub: unknown = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')).sub;
    return typeof sub === 'string' ? sub : null;
  } catch {
    return null;
  }
}

type SessionRead = { profile: SessionProfile | null; deviceBlocked: boolean };
const SIGNED_OUT: SessionRead = { profile: null, deviceBlocked: false };

/**
 * Current user's profile (null when signed out / inactive / not approved), and whether the single-device lock refused this
 * session (029). Cached per request. Uses getUser() (verifies the JWT with Supabase Auth). `permissions` are the EFFECTIVE
 * flags (role and department ceilings applied, same rules as app.effective_permissions in SQL).
 */
export const readSession = cache(async (): Promise<SessionRead> => {
  const supabase = await createClient();
  // The id in the cookie's token only lets the profile query start alongside getUser(); it is trusted for nothing:
  // the row is used only when the VERIFIED user has that same id (and RLS checks the token on the query itself).
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const claimedId = session ? tokenSubject(session.access_token) : null;
  if (!claimedId) return SIGNED_OUT;

  const deviceKey = await readDeviceKey();
  const [
    {
      data: { user },
    },
    { data },
    // An error (029 not applied yet) leaves the status empty: the database policies are what protect the data.
    { data: deviceStatus },
    // False for anyone but a salesperson with the owner's switch on (043), and when 043 is not applied yet.
    { data: selfApproval },
  ] = await Promise.all([
    supabase.auth.getUser(),
    // Own row through my_profile() (034): permissions and must_change_password are not readable from the table itself.
    supabase
      .rpc('my_profile')
      .select('id, employee_code, full_name, designation, department, role, is_active, approval_status, manager_id, permissions, must_change_password, avatar_path')
      .eq('id', claimedId)
      .maybeSingle(),
    supabase.rpc('my_device_status', { p_key_hash: deviceKey ? hashDeviceKey(deviceKey) : '' }),
    supabase.rpc('can_self_approve_dealers'),
  ]);
  if (!user) return SIGNED_OUT;
  // The development bypass skips only the device comparison: an unregistered session still reads no profile row.
  // Never for a dealer: their lock is always on.
  if (deviceStatus === 'blocked' && !(deviceLockDevBypass() && data && !isDealerRole(data.role))) return { profile: null, deviceBlocked: true };
  if (data?.id !== user.id) return SIGNED_OUT;

  if (!data || !data.is_active || data.approval_status !== 'APPROVED') return SIGNED_OUT;
  const profile: SessionProfile = {
    id: data.id,
    employee_code: data.employee_code,
    full_name: data.full_name,
    designation: data.designation,
    department: data.department,
    role: data.role as UserRole,
    manager_id: data.manager_id ?? null,
    permissions: effectivePermissions(data.role, data.department, data.permissions),
    mustChangePassword: data.must_change_password === true,
    dealerSelfApproval: selfApproval === true,
    // Path read from the person's OWN profile row.
    avatarUrl: data.avatar_path ? ((await signMediaPaths('staff-avatars', [data.avatar_path]))[data.avatar_path] ?? null) : null,
  };
  return { profile, deviceBlocked: false };
});

/** The signed-in, usable profile, or null (a device-blocked session counts as signed out). */
export const getSessionProfile = async (): Promise<SessionProfile | null> => (await readSession()).profile;

/**
 * Any signed-in, active internal person (owner, manager, staff). Redirects to /login otherwise; a session the device lock
 * refused goes to /auth/device-check, which can clear the cookies (a Server Component cannot).
 */
export async function requireSession(): Promise<SessionProfile> {
  const { profile, deviceBlocked } = await readSession();
  if (deviceBlocked) redirect('/auth/device-check');
  if (profile && isDealerRole(profile.role)) redirect('/dealer');
  if (!profile || !isInternalRole(profile.role)) redirect('/login');
  if (profile.mustChangePassword) redirect('/change-password');
  return profile;
}

/** Dealer pages: a signed-in dealer login on its registered phone. Staff are sent back to their own app. */
export async function requireDealer(): Promise<SessionProfile> {
  const { profile, deviceBlocked } = await readSession();
  if (deviceBlocked) redirect('/auth/device-check');
  if (!profile) redirect('/dealer/login');
  if (!isDealerRole(profile.role)) redirect('/');
  return profile;
}

const CHANGE_FIRST = 'Set a new password first.';

/** For pages/layouts: redirect to /login when signed out, home when the role is not allowed. */
export async function requireRole(roles: readonly UserRole[]): Promise<SessionProfile> {
  const profile = await requireSession();
  if (!roles.includes(profile.role)) redirect('/?denied=1');
  return profile;
}

/**
 * For pages/layouts: the person needs the flag (or ANY of the flags when given a list). The owner always passes.
 * Denied people go to the home page (`/` needs no flag, so this never loops).
 */
export async function requirePermission(permission: Permission | readonly Permission[]): Promise<SessionProfile> {
  const profile = await requireSession();
  // The flag name lets Home say which switch is missing.
  if (!canAccess(profile, permission)) redirect(`/?denied=${typeof permission === 'string' ? permission : permission[0]}`);
  return profile;
}

/** Return pickup pages: anyone who does not handle pickups is sent to their own start screen. */
export function refuseReturnPickup(profile: SessionProfile): void {
  if (!canHandleReturnPickup(profile)) redirect(getStartScreenForUser(profile));
}

/** Customer-facing showroom pages (kiosk, lookbook, compare): Digital Marketing and INDFURN Team are sent home. */
export function refuseShowroom(profile: SessionProfile): void {
  if (isShowroomClosed(profile)) redirect('/?denied=1');
}

/** Staff ID photos and the studio: media rights or the owner (SQL: app.can_work_staff_photos). */
export async function requireStaffPhotos(): Promise<SessionProfile> {
  const profile = await requireSession();
  if (!canManageStaffPhotos(profile)) redirect('/?denied=1');
  return profile;
}

type AuthResult = { ok: true; profile: SessionProfile } | { ok: false; error: string };

/** `requireDealer` for server actions and route handlers. */
export async function authorizeDealer(): Promise<AuthResult> {
  const profile = await getSessionProfile();
  if (!profile || !isDealerRole(profile.role)) return { ok: false, error: 'Your session has ended. Sign in again.' };
  return { ok: true, profile };
}

/** `requireStaffPhotos` for server actions and route handlers. */
export async function authorizeStaffPhotos(): Promise<AuthResult> {
  const profile = await getSessionProfile();
  if (!profile || !isInternalRole(profile.role)) return { ok: false, error: 'Your session has ended. Sign in again.' };
  if (profile.mustChangePassword) return { ok: false, error: CHANGE_FIRST };
  if (!canManageStaffPhotos(profile)) return { ok: false, error: 'ID photos are managed by people with “Product images & banners”.' };
  return { ok: true, profile };
}

/** For server actions / route handlers: never redirects, returns a typed failure instead. */
export async function authorize(roles: readonly UserRole[]): Promise<AuthResult> {
  const profile = await getSessionProfile();
  if (!profile) return { ok: false, error: 'Your session has ended. Sign in again.' };
  if (profile.mustChangePassword) return { ok: false, error: CHANGE_FIRST };
  if (!roles.includes(profile.role)) return { ok: false, error: 'Your role is not allowed to do this.' };
  return { ok: true, profile };
}

/** Server actions / route handlers: the flag (or any of the flags). Same failure shape as `authorize`. */
export async function authorizePermission(permission: Permission | readonly Permission[]): Promise<AuthResult> {
  const profile = await getSessionProfile();
  if (!profile || !isInternalRole(profile.role)) return { ok: false, error: 'Your session has ended. Sign in again.' };
  if (profile.mustChangePassword) return { ok: false, error: CHANGE_FIRST };
  if (!canAccess(profile, permission)) return { ok: false, error: 'Your account is not allowed to do this.' };
  return { ok: true, profile };
}
