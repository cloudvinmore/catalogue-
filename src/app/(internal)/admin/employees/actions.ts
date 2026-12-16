'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorize } from '@/lib/auth/session';
import { employeeEmail } from '@/lib/auth/employee';
import { clearFailures, signInKey } from '@/lib/auth/attempts';
import { rotateCardToken, writeCardChange } from '@/lib/staff-card-write';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { cardFields, employeeSchema, managerId, mobile, password, permissionsSchema } from '@/lib/validation/employee';
import { INTERNAL_ROLES } from '@/lib/types';
import type { ActionResult } from '@/lib/utils';

const uuid = z.string().uuid();
const BAN_FOREVER = '876000h'; // ~100 years

const createSchema = employeeSchema.extend({ permissions: permissionsSchema.optional() });

export async function createEmployee(input: unknown): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the form.' };
  const e = parsed.data;

  const admin = createAdminClient();
  const { data: existing } = await admin.from('profiles').select('id').eq('employee_code', e.employee_code).maybeSingle();
  if (existing) return { ok: false, error: `${e.employee_code} already has an account.` };

  const { data: created, error } = await admin.auth.admin.createUser({
    email: employeeEmail(e.employee_code),
    password: e.password,
    email_confirm: true,
    user_metadata: { employee_code: e.employee_code },
  });
  if (error || !created.user) return { ok: false, error: error?.message ?? 'Could not create the login.' };

  const { error: profileError } = await admin.from('profiles').insert({
    id: created.user.id,
    employee_code: e.employee_code,
    full_name: e.full_name,
    phone: e.phone || null,
    designation: e.designation || null,
    department: e.department || null,
    organisation: e.organisation || null,
    doj: e.doj || null,
    blood_group: e.blood_group || null,
    emergency_phone: e.emergency_phone || null,
    role: e.role,
    // INDFURN Team accounts are the owner's alone (045), so they never sit in a manager's team.
    manager_id: e.role === 'ops_staff' ? null : e.manager_id || null,
    // Empty = the role's defaults (trigger). Anything sent is clamped by the ceilings in app.guard_profile_write.
    permissions: e.permissions ?? {},
    approval_status: 'APPROVED',
    is_active: true,
    must_change_password: true, // the password typed here is temporary
  });
  if (profileError) {
    await admin.auth.admin.deleteUser(created.user.id);
    return { ok: false, error: profileError.message };
  }

  revalidatePath('/', 'layout');
  return { ok: true };
}

const updateSchema = z.object({
  id: uuid,
  full_name: z.string().trim().min(2).max(100),
  phone: mobile,
  designation: z.string().trim().max(60),
  department: z.string().trim().max(60),
  ...cardFields,
  role: z.enum(INTERNAL_ROLES),
  manager_id: managerId,
  permissions: permissionsSchema.optional(),
});

export async function updateEmployee(input: unknown): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the form.' };
  const u = parsed.data;
  if (u.id === auth.profile.id && u.role !== 'super_admin') return { ok: false, error: 'You cannot remove your own admin role.' };

  const supabase = await createClient();
  const { error } = await supabase
    .from('profiles')
    .update({
      full_name: u.full_name,
      phone: u.phone || null,
      designation: u.designation || null,
      department: u.department || null,
      organisation: u.organisation || null,
      doj: u.doj || null,
      blood_group: u.blood_group || null,
      emergency_phone: u.emergency_phone || null,
      role: u.role,
      manager_id: u.role === 'super_admin' || u.role === 'ops_staff' ? null : u.manager_id || null,
      // Left out = the trigger keeps the flags (or resets them to the new role's defaults when the role changed).
      ...(u.permissions ? { permissions: u.permissions } : {}),
    })
    .eq('id', u.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath('/admin/employees');
  return { ok: true };
}

/** One-tap feature switches. The owner may set any flag; the ceilings (no prices for warehouse / production, DP needs MRP, ...) still apply in SQL. */
export async function setEmployeePermissions(id: string, permissions: unknown): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success) return { ok: false, error: 'Unknown employee.' };
  const parsed = permissionsSchema.safeParse(permissions);
  if (!parsed.success) return { ok: false, error: 'Unknown feature.' };

  const supabase = await createClient();
  const { data, error } = await supabase.from('profiles').update({ permissions: parsed.data }).eq('id', id).select('id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'Unknown employee.' };
  revalidatePath('/admin/employees');
  return { ok: true };
}

/** Portrait and phone opt-in for the public ID card. */
export async function setEmployeeCard(id: string, change: unknown): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const res = await writeCardChange(id, change);
  if (res.ok) revalidatePath('/admin/employees');
  return res;
}

/** Replace the QR link on someone's ID card. The account is untouched. */
export async function renewEmployeeCard(id: string): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const res = await rotateCardToken(id);
  if (res.ok) revalidatePath('/admin/employees');
  return res;
}

export async function setEmployeeActive(id: string, active: boolean): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success) return { ok: false, error: 'Unknown employee.' };
  if (id === auth.profile.id && !active) return { ok: false, error: 'You cannot deactivate your own account.' };

  const supabase = await createClient();
  const { error } = await supabase.from('profiles').update({ is_active: active }).eq('id', id);
  if (error) return { ok: false, error: error.message };
  // Ban also revokes refresh tokens, so a deactivated phone is signed out at next refresh.
  const { error: banError } = await createAdminClient().auth.admin.updateUserById(id, { ban_duration: active ? 'none' : BAN_FOREVER });
  if (banError) return { ok: false, error: banError.message };

  revalidatePath('/', 'layout');
  return { ok: true };
}

/** Unbinds the person's device, so their next sign-in binds a new one. `removePasskeys` is for a lost phone. */
export async function resetStaffDevice(id: string, removePasskeys: boolean): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success || typeof removePasskeys !== 'boolean') return { ok: false, error: 'Unknown employee.' };

  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_reset_staff_device', { p_profile: id });
  if (error) return { ok: false, error: error.message };

  // Service role: passkey rows are readable and removable only by their owner under RLS.
  const admin = createAdminClient();
  if (removePasskeys) {
    const { error: passkeyError } = await admin.from('user_passkeys').delete().eq('user_id', id);
    if (passkeyError) return { ok: false, error: 'The device was reset, but Face ID / fingerprint sign-ins were not removed. Try again.' };
  }
  const { data: person } = await admin.from('profiles').select('employee_code').eq('id', id).maybeSingle();
  if (person?.employee_code) await clearFailures(signInKey(person.employee_code));
  revalidatePath('/admin/employees');
  return { ok: true };
}

export async function setStaffDeviceLock(id: string, enabled: boolean): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success || typeof enabled !== 'boolean') return { ok: false, error: 'Unknown employee.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_set_device_lock', { p_profile: id, p_enabled: enabled });
  if (error) return { ok: false, error: error.message };
  revalidatePath('/admin/employees');
  return { ok: true };
}

export async function resetEmployeePassword(id: string, newPassword: string): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success) return { ok: false, error: 'Unknown employee.' };
  const pw = password.safeParse(newPassword);
  if (!pw.success) return { ok: false, error: pw.error.issues[0]?.message ?? 'Weak password.' };

  const admin = createAdminClient();
  const { error } = await admin.auth.admin.updateUserById(id, { password: pw.data });
  if (error) return { ok: false, error: error.message };
  const { data: person, error: flagError } = await admin
    .from('profiles')
    // Resetting your own password is choosing it; anyone else's is temporary.
    .update({ must_change_password: id !== auth.profile.id })
    .eq('id', id)
    .select('employee_code')
    .maybeSingle();
  if (flagError) return { ok: false, error: 'The password was reset, but the account was not marked. Try again.' };
  // Expo-day rescue: a locked-out person can sign in with the new password at once.
  if (person?.employee_code) await clearFailures(signInKey(person.employee_code));
  return { ok: true };
}
