'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorize } from '@/lib/auth/session';
import { EMPLOYEE_CODE_RE, employeeEmail, normalizeEmployeeCode } from '@/lib/auth/employee';
import { clearFailures, signInKey } from '@/lib/auth/attempts';
import { parseResetPassword, sanitizeResetPassword } from '@/lib/auth/password-reset';
import { formatAuthPasswordError } from '@/lib/auth/password-strength';
import { CARD_REPLACE_REASONS, type CardReplaceReason } from '@/lib/staff-cards-shared';
import { rotateCardToken, writeCardChange } from '@/lib/staff-card-write';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { cardFields, employeeSchema, managerId, mobile, password, permissionsSchema } from '@/lib/validation/employee';
import { OPS_DUTIES } from '@/lib/auth/permissions';
import { INTERNAL_ROLES } from '@/lib/types';
import type { ActionResult } from '@/lib/utils';
import { dbMessage } from '@/lib/db-messages';

const uuid = z.string().uuid();
const BAN_FOREVER = '876000h'; // ~100 years

const createSchema = employeeSchema.extend({ permissions: permissionsSchema.optional() });

export async function createEmployee(input: unknown): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const sanitized =
    input && typeof input === 'object' && 'password' in input
      ? { ...(input as Record<string, unknown>), password: sanitizeResetPassword((input as Record<string, unknown>).password) }
      : input;
  const parsed = createSchema.safeParse(sanitized);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Review the highlighted fields.' };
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
  if (error || !created.user) return { ok: false, error: formatAuthPasswordError(error, 'reset', 'admin-create') };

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
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Review the highlighted fields.' };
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
  if (error) return { ok: false, error: dbMessage(error) };
  revalidatePath('/admin/employees');
  return { ok: true };
}

/** One-tap feature switches. The owner may set any flag; the ceilings (no prices for warehouse / production, DP needs MRP, ...) still apply in SQL. */
export async function setEmployeePermissions(id: string, permissions: unknown): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success) return { ok: false, error: 'This person could not be found. Refresh the page and try again.' };
  const parsed = permissionsSchema.safeParse(permissions);
  if (!parsed.success) return { ok: false, error: 'This permission could not be found. Refresh the page and try again.' };

  const supabase = await createClient();
  const { data, error } = await supabase.from('profiles').update({ permissions: parsed.data }).eq('id', id).select('id');
  if (error) return { ok: false, error: dbMessage(error) };
  if (!data?.length) return { ok: false, error: 'This person could not be found. Refresh the page and try again.' };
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

const replaceCardSchema = z.object({
  reason: z.enum(CARD_REPLACE_REASONS).default('LOST'),
  note: z.string().trim().max(240).optional(),
});

/** Replace the permanent QR link on someone's ID card (Owner only). Preserves old token history in staff_cards (061). */
export async function renewEmployeeCard(id: string, opts?: { reason?: CardReplaceReason; note?: string }): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success) return { ok: false, error: 'That change is not valid.' };
  const parsed = replaceCardSchema.safeParse(opts ?? {});
  if (!parsed.success) return { ok: false, error: 'Choose a valid replacement reason.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('owner_replace_staff_card', {
    p_profile_id: id,
    p_reason: parsed.data.reason,
    p_note: parsed.data.note || null,
    p_batch_label: null,
  });
  if (error) {
    // Graceful fallback if migration 061 has not been pasted yet.
    if (error.code === 'PGRST202') {
      const res = await rotateCardToken(id);
      if (res.ok) {
        revalidatePath('/admin/employees');
        revalidatePath('/admin/cards');
      }
      return res;
    }
    return { ok: false, error: dbMessage(error, 'The card link was not replaced.') };
  }
  revalidatePath('/admin/employees');
  revalidatePath('/admin/cards');
  revalidatePath('/admin/staff-media');
  return { ok: true };
}

/**
 * Safely renames a staff member's Staff ID (`employee_code`) WITHOUT changing their permanent QR token.
 * Updates both `auth.users.email` (derived from employee_code) and `profiles.employee_code`, rolling back Auth if DB fails.
 */
export async function changeEmployeeCode(id: string, rawNewCode: string): Promise<ActionResult<{ employee_code: string }>> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success) return { ok: false, error: 'This person could not be found.' };
  const newCode = normalizeEmployeeCode(rawNewCode);
  if (!EMPLOYEE_CODE_RE.test(newCode)) return { ok: false, error: 'Use letters, numbers and dashes only (e.g. IN1042 or VN1042).' };

  const admin = createAdminClient();
  const { data: current } = await admin.from('profiles').select('id, employee_code, role').eq('id', id).maybeSingle();
  if (!current) return { ok: false, error: 'This person could not be found.' };
  const oldCode = (current.employee_code ?? '').trim().toUpperCase();
  if (oldCode === newCode) return { ok: true, data: { employee_code: newCode } };

  const { data: taken } = await admin.from('profiles').select('id').eq('employee_code', newCode).maybeSingle();
  if (taken && taken.id !== id) return { ok: false, error: `${newCode} is already used by another account.` };

  const { error: authErr } = await admin.auth.admin.updateUserById(id, {
    email: employeeEmail(newCode),
    email_confirm: true,
    user_metadata: { employee_code: newCode },
  });
  if (authErr) return { ok: false, error: `Could not update login email: ${authErr.message}` };

  const { error: profErr } = await admin.from('profiles').update({ employee_code: newCode }).eq('id', id);
  if (profErr) {
    // Roll back Auth email so password/passkey login stays consistent with profiles.employee_code.
    if (oldCode) {
      await admin.auth.admin.updateUserById(id, {
        email: employeeEmail(oldCode),
        email_confirm: true,
        user_metadata: { employee_code: oldCode },
      });
    }
    return { ok: false, error: dbMessage(profErr, 'Could not update Staff ID.') };
  }

  if (oldCode) await clearFailures(signInKey(oldCode));
  await clearFailures(signInKey(newCode));
  revalidatePath('/admin/employees');
  revalidatePath('/admin/staff-media');
  revalidatePath('/admin/cards');
  revalidatePath('/team');
  return { ok: true, data: { employee_code: newCode } };
}

export async function setEmployeeActive(id: string, active: boolean): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success) return { ok: false, error: 'This person could not be found. Refresh the page and try again.' };
  if (id === auth.profile.id && !active) return { ok: false, error: 'You cannot deactivate your own account.' };

  const supabase = await createClient();
  const { error } = await supabase.from('profiles').update({ is_active: active }).eq('id', id);
  if (error) return { ok: false, error: dbMessage(error) };
  // Ban also revokes refresh tokens, so a deactivated phone is signed out at next refresh.
  const { error: banError } = await createAdminClient().auth.admin.updateUserById(id, { ban_duration: active ? 'none' : BAN_FOREVER });
  if (banError) return { ok: false, error: banError.message };

  revalidatePath('/', 'layout');
  return { ok: true };
}

const activateSchema = z.object({
  id: uuid,
  /** Desk duties to switch on. None = Delivery / Driver. */
  duties: z.array(z.enum(OPS_DUTIES)).max(OPS_DUTIES.length),
  /** Optional temporary password. Empty keeps the one they had. */
  password: z.union([z.literal(''), password]),
});

/**
 * Brings a retired roster account back as INDFURN Team, with its Staff ID, name, photo and ID card unchanged (049). The role,
 * duties and Active switch change in one database call with the owner's session; the service role only lifts the Auth ban
 * and sets the temporary password, after that call succeeded.
 */
export async function activateAsTeam(input: unknown): Promise<ActionResult<{ warning: string | null }>> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const sanitized =
    input && typeof input === 'object' && 'password' in input
      ? { ...(input as Record<string, unknown>), password: sanitizeResetPassword((input as Record<string, unknown>).password) }
      : input;
  const parsed = activateSchema.safeParse(sanitized);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Review the highlighted fields.' };
  const { id, duties, password: temporary } = parsed.data;

  const { data: code, error } = await (await createClient()).rpc('owner_activate_as_team', { p_profile: id, p_duties: duties });
  if (error) {
    if (error.code === 'PGRST202') return { ok: false, error: 'This feature is awaiting a system update. Contact technical support.' };
    return { ok: false, error: dbMessage(error) };
  }

  const admin = createAdminClient();
  let warning: string | null = null;
  const { error: unbanError } = await admin.auth.admin.updateUserById(id, { ban_duration: 'none' });
  if (unbanError) {
    console.error('[staff] activate sign-in', unbanError.message);
    warning = 'They are active, but their sign-in could not be opened. Switch them off and on again, then set a password.';
  } else if (temporary) {
    // Marked temporary first: if the password call then fails, nobody is left with an unmarked new password.
    const { error: flagError } = await admin.from('profiles').update({ must_change_password: true }).eq('id', id);
    if (flagError) {
      warning = 'They are active, but the password was not changed. Set it from their row.';
    } else {
      const { error: pwError } = await admin.auth.admin.updateUserById(id, { password: temporary });
      if (pwError) {
        warning = `They are active, but the password was not changed. ${formatAuthPasswordError(pwError, 'reset', 'admin-activate')}`;
      }
    }
  }
  if (typeof code === 'string') await clearFailures(signInKey(code));

  revalidatePath('/', 'layout');
  return { ok: true, data: { warning } };
}

/** Unbinds the person's device, so their next sign-in binds a new one. `removePasskeys` is for a lost phone. */
export async function resetStaffDevice(id: string, removePasskeys: boolean): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success || typeof removePasskeys !== 'boolean') return { ok: false, error: 'This person could not be found. Refresh the page and try again.' };

  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_reset_staff_device', { p_profile: id });
  if (error) return { ok: false, error: dbMessage(error) };

  // Service role: passkey rows are readable and removable only by their owner under RLS.
  const admin = createAdminClient();
  if (removePasskeys) {
    const { error: passkeyError } = await admin.from('user_passkeys').delete().eq('user_id', id);
    if (passkeyError) return { ok: false, error: 'The device was reset, but Face ID and fingerprint sign-ins were not removed. Please try again.' };
  }
  const { data: person } = await admin.from('profiles').select('employee_code').eq('id', id).maybeSingle();
  if (person?.employee_code) await clearFailures(signInKey(person.employee_code));
  revalidatePath('/admin/employees');
  return { ok: true };
}

export async function setStaffDeviceLock(id: string, enabled: boolean): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success || typeof enabled !== 'boolean') return { ok: false, error: 'This person could not be found. Refresh the page and try again.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_set_device_lock', { p_profile: id, p_enabled: enabled });
  if (error) return { ok: false, error: dbMessage(error) };
  revalidatePath('/admin/employees');
  return { ok: true };
}

export async function resetEmployeePassword(id: string, newPassword: string): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success) return { ok: false, error: 'This person could not be found. Refresh the page and try again.' };
  const pw = parseResetPassword(newPassword);
  if (!pw.ok) return { ok: false, error: pw.error };

  const admin = createAdminClient();
  const { error } = await admin.auth.admin.updateUserById(id, { password: pw.password });
  if (error) return { ok: false, error: formatAuthPasswordError(error, 'reset', 'admin-reset') };
  const { data: person, error: flagError } = await admin
    .from('profiles')
    // Resetting your own password is choosing it; anyone else's is temporary.
    .update({ must_change_password: id !== auth.profile.id })
    .eq('id', id)
    .select('employee_code')
    .maybeSingle();
  if (flagError) return { ok: false, error: 'The password was reset, but a new-password prompt was not set. Please try again.' };
  // Expo-day rescue: a locked-out person can sign in with the new password at once.
  if (person?.employee_code) {
    try {
      await clearFailures(signInKey(person.employee_code));
    } catch (err) {
      console.error('[staff] clear login failures', err);
    }
  }
  return { ok: true };
}
