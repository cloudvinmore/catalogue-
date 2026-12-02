import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { isInternalRole } from '@/lib/auth/roles';
import { canAccess, effectivePermissions, type Permission } from '@/lib/auth/permissions';
import type { SessionProfile, UserRole } from '@/lib/types';

/**
 * Current user's profile, or null when signed out / inactive / not approved.
 * Cached per request. Uses getUser() (verifies the JWT with Supabase Auth). `permissions` are the EFFECTIVE flags
 * (role and department ceilings applied, same rules as app.effective_permissions in SQL).
 */
export const getSessionProfile = cache(async (): Promise<SessionProfile | null> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data } = await supabase
    .from('profiles')
    .select('id, employee_code, full_name, designation, department, role, is_active, approval_status, manager_id, permissions')
    .eq('id', user.id)
    .maybeSingle();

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
  };
});

/** Any signed-in, active internal person (owner, manager, staff). Redirects to /login otherwise. */
export async function requireSession(): Promise<SessionProfile> {
  const profile = await getSessionProfile();
  if (!profile || !isInternalRole(profile.role)) redirect('/login');
  return profile;
}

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

type AuthResult = { ok: true; profile: SessionProfile } | { ok: false; error: string };

/** For server actions / route handlers: never redirects, returns a typed failure instead. */
export async function authorize(roles: readonly UserRole[]): Promise<AuthResult> {
  const profile = await getSessionProfile();
  if (!profile) return { ok: false, error: 'Your session has ended. Sign in again.' };
  if (!roles.includes(profile.role)) return { ok: false, error: 'Your role is not allowed to do this.' };
  return { ok: true, profile };
}

/** Server actions / route handlers: the flag (or any of the flags). Same failure shape as `authorize`. */
export async function authorizePermission(permission: Permission | readonly Permission[]): Promise<AuthResult> {
  const profile = await getSessionProfile();
  if (!profile || !isInternalRole(profile.role)) return { ok: false, error: 'Your session has ended. Sign in again.' };
  if (!canAccess(profile, permission)) return { ok: false, error: 'Your account is not allowed to do this.' };
  return { ok: true, profile };
}
