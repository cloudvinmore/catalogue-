'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { EMPLOYEE_CODE_RE, employeeEmail, normalizeEmployeeCode } from '@/lib/auth/employee';
import { isInternalRole } from '@/lib/auth/roles';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { safeNextPath } from '@/lib/utils';

export type SignInState = { error?: string };

const SignIn = z.object({
  employee_code: z.string().transform(normalizeEmployeeCode).pipe(z.string().regex(EMPLOYEE_CODE_RE)),
  password: z.string().min(1).max(200),
  next: z.string().optional(),
});

const GENERIC_ERROR = 'Employee ID or password is incorrect.';

export async function signIn(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const parsed = SignIn.safeParse({
    employee_code: formData.get('employee_code') ?? '',
    password: formData.get('password') ?? '',
    next: formData.get('next') ?? undefined,
  });
  if (!parsed.success) return { error: GENERIC_ERROR };
  const { employee_code, password, next } = parsed.data;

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

  redirect(safeNextPath(next, '/'));
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect('/login');
}
