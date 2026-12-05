import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { signMediaPaths } from '@/lib/storage-urls';
import { isInternalRole } from '@/lib/auth/roles';
import { canAccess, canManageStaffPhotos, effectivePermissions, type Permission } from '@/lib/auth/permissions';
import type { SessionProfile, UserRole } from '@/lib/types';

/** `sub` of an access token, unverified. */
function tokenSubject(token: string): string | null {
  try {
    const sub: unknown = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')).sub;
    return typeof sub === 'string' ? sub : null;
  } catch {
    return null;
  }
}

/**
 * Current user's profile, or null when signed out / inactive / not approved.
 * Cached per request. Uses getUser() (verifies the JWT with Supabase Auth). `permissions` are the EFFECTIVE flags
 * (role and department ceilings applied, same rules as app.effective_permissions in SQL).
 */
export const getSessionProfile = cache(async (): Promise<SessionProfile | null> => {
  const supabase = await createClient();
  // The id in the cookie's token only lets the profile query start alongside getUser(); it is trusted for nothing:
  // the row is used only when the VERIFIED user has that same id (and RLS checks the token on the query itself).
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const claimedId = session ? tokenSubject(session.access_token) : null;
  if (!claimedId) return null;

  const [
    {
      data: { user },
    },
    { data },
  ] = await Promise.all([
    supabase.auth.getUser(),
    supabase
      .from('profiles')
      .select('id, employee_code, full_name, designation, department, role, is_active, approval_status, manager_id, permissions, must_change_password, avatar_path')
      .eq('id', claimedId)
      .maybeSingle(),
  ]);
  if (!user || data?.id !== user.id) return null;

  if (!data || !data.is_active || data.approval_status !== 'APPROVED') return null;
  return {
    id: data.id,
    employee_code: data.employee_code,
    full_name: data.full_name,
    designation: data.designation,
    department: data.department,
    role: data.role as UserRole,
    manager_id: data.manager_id ?? null,
    permissions: effectivePermissions(data.role, data.department, data.permissions),
    mustChangePassword: data.must_change_password === true,
    // Path read from the person's OWN profile row.
    avatarUrl: data.avatar_path ? ((await signMediaPaths('staff-avatars', [data.avatar_path]))[data.avatar_path] ?? null) : null,
  };
});

/** Any signed-in, active internal person (owner, manager, staff). Redirects to /login otherwise. */
export async function requireSession(): Promise<SessionProfile> {
  const profile = await getSessionProfile();
  if (!profile || !isInternalRole(profile.role)) redirect('/login');
  if (profile.mustChangePassword) redirect('/change-password');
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

/** Staff ID photos and the studio: Graphics & Digital Marketing, or the owner (SQL: app.is_graphics / app.is_admin). */
export async function requireStaffPhotos(): Promise<SessionProfile> {
  const profile = await requireSession();
  if (!canManageStaffPhotos(profile)) redirect('/?denied=1');
  return profile;
}

type AuthResult = { ok: true; profile: SessionProfile } | { ok: false; error: string };

/** `requireStaffPhotos` for server actions and route handlers. */
export async function authorizeStaffPhotos(): Promise<AuthResult> {
  const profile = await getSessionProfile();
  if (!profile || !isInternalRole(profile.role)) return { ok: false, error: 'Your session has ended. Sign in again.' };
  if (profile.mustChangePassword) return { ok: false, error: CHANGE_FIRST };
  if (!canManageStaffPhotos(profile)) return { ok: false, error: 'ID photos are managed by the Graphics & Digital Marketing team.' };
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
