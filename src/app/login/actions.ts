'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { EMPLOYEE_CODE_RE, employeeEmail, normalizeEmployeeCode } from '@/lib/auth/employee';
import { isInternalRole } from '@/lib/auth/roles';
import { getSessionProfile } from '@/lib/auth/session';
import { deactivateVisit } from '@/lib/customer-session';
import { parsePortal, roleAllowedInPortal, type Portal } from '@/lib/auth/portal';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { safeNextPath } from '@/lib/utils';

export type SignInState = { error?: string; wrongPortal?: Portal };

const SignIn = z.object({
  employee_code: z.string().transform(normalizeEmployeeCode).pipe(z.string().regex(EMPLOYEE_CODE_RE)),
  password: z.string().min(1).max(200),
  next: z.string().optional(),
  portal: z.string().optional(),
});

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

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email: employeeEmail(employee_code), password });
  if (error || !data.user) return { error: GENERIC_ERROR };

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, is_active, approval_status')
    .eq('id', data.user.id)
    .maybeSingle();

  if (!profile || !profile.is_active || profile.approval_status !== 'APPROVED' || !isInternalRole(profile.role)) {
    await supabase.auth.signOut();
    return { error: 'This account is not active for the staff app. Ask the admin to check it.' };
  }

  // Owners/admins use their own door and floor staff theirs; the role always comes from the database.
  if (!roleAllowedInPortal(portal, profile.role)) {
    await supabase.auth.signOut();
    return portal === 'admin'
      ? { error: 'This account signs in on the staff page.', wrongPortal: 'staff' }
      : { error: 'Owner and admin accounts sign in on the Owner / Admin page.', wrongPortal: 'admin' };
  }

  await deactivateVisit(); // never inherit the previous person's active customer on a shared device
  redirect(safeNextPath(next, portal === 'admin' ? '/admin/products' : '/'));
}

export async function signOut() {
  const profile = await getSessionProfile();
  const supabase = await createClient();
  await supabase.auth.signOut();
  await deactivateVisit();
  redirect(profile?.role === 'super_admin' ? '/admin/login' : '/login');
}
