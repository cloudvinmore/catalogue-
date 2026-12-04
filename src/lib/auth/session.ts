import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { signPrivatePaths } from '@/lib/products';
import { isInternalRole } from '@/lib/auth/roles';
import { canAccess, effectivePermissions, type Permission } from '@/lib/auth/permissions';
import type { SessionProfile, UserRole } from '@/lib/types';

// Signed portrait links, reused for 50 minutes so the browser does not download the same face on every page. Keyed by the
// path read from the person's OWN profile row; a new upload has a new path.
const avatarLinks = new Map<string, { url: string; until: number }>();

async function ownAvatarUrl(path: string | null): Promise<string | null> {
  if (!path) return null;
  const hit = avatarLinks.get(path);
  if (hit && hit.until > Date.now()) return hit.url;
  const url = (await signPrivatePaths('staff-avatars', [path], 60 * 60))[path] ?? null;
  if (avatarLinks.size > 1000) avatarLinks.clear();
  if (url) avatarLinks.set(path, { url, until: Date.now() + 50 * 60_000 });
  return url;
}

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
    .select('id, employee_code, full_name, designation, department, role, is_active, approval_status, manager_id, permissions, must_change_password, avatar_path')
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
    mustChangePassword: data.must_change_password === true,
    avatarUrl: await ownAvatarUrl(data.avatar_path),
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

type AuthResult = { ok: true; profile: SessionProfile } | { ok: false; error: string };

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
