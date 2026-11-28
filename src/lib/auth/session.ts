import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { isInternalRole } from '@/lib/auth/roles';
import type { SessionProfile, UserRole } from '@/lib/types';

/**
 * Current user's profile, or null when signed out / inactive / not approved.
 * Cached per request. Uses getUser() (verifies the JWT with Supabase Auth).
 */
export const getSessionProfile = cache(async (): Promise<SessionProfile | null> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data } = await supabase
    .from('profiles')
    .select('id, employee_code, full_name, designation, department, role, is_active, approval_status')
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
  };
});

/** For pages/layouts: redirect to /login when signed out, home when the role is not allowed. */
export async function requireRole(roles: readonly UserRole[]): Promise<SessionProfile> {
  const profile = await getSessionProfile();
  if (!profile || !isInternalRole(profile.role)) redirect('/login');
  if (!roles.includes(profile.role)) redirect('/?denied=1');
  return profile;
}

/** For server actions / route handlers: never redirects, returns a typed failure instead. */
export async function authorize(
  roles: readonly UserRole[],
): Promise<{ ok: true; profile: SessionProfile } | { ok: false; error: string }> {
  const profile = await getSessionProfile();
  if (!profile) return { ok: false, error: 'Your session has ended. Sign in again.' };
  if (!roles.includes(profile.role)) return { ok: false, error: 'Your role is not allowed to do this.' };
  return { ok: true, profile };
}
