'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorize } from '@/lib/auth/session';
import { canAddMarketing, canManageTeam, isTeamRole, PERMISSIONS, type PermissionSet } from '@/lib/auth/permissions';
import { employeeEmail } from '@/lib/auth/employee';
import { clearFailures, signInKey } from '@/lib/auth/attempts';
import { parseResetPassword, sanitizeResetPassword } from '@/lib/auth/password-reset';
import { formatAuthPasswordError } from '@/lib/auth/password-strength';
import { writeCardChange } from '@/lib/staff-card-write';
import { resetPersonalDevice } from '@/lib/device/team';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { permissionsSchema, teamMemberSchema } from '@/lib/validation/employee';
import type { ActionResult } from '@/lib/utils';
import type { SessionProfile } from '@/lib/types';
import { dbMessage } from '@/lib/db-messages';

/**
 * Team console writes. Who may do what is decided in Postgres (profiles_insert_manager / profiles_update_manager RLS plus the
 * app.guard_profile_write trigger: own team only, operational roles only, never a flag the manager lacks), and every profile write
 * here runs on the CALLER'S session so those rules apply. The service role is used only for what Auth needs (creating the login,
 * banning / unbanning it, resetting a password) and for resetting a member's registered device (the device tables have no
 * policies). Each of those happens only AFTER the caller's session proved the person is on the caller's team.
 */

const uuid = z.string().uuid();
const BAN_FOREVER = '876000h'; // ~100 years

type Gate = { ok: true; profile: SessionProfile; leaderId: string } | { ok: false; error: string };

/** Managers always act on their own team (any client-sent leader id is ignored). The owner names which manager's team. */
async function gate(leaderId: unknown): Promise<Gate> {
  const auth = await authorize(['super_admin', 'manager']);
  if (!auth.ok) return auth;
  if (!canManageTeam(auth.profile)) return { ok: false, error: 'Your account cannot manage a team.' };
  if (auth.profile.role === 'manager') return { ok: true, profile: auth.profile, leaderId: auth.profile.id };
  const parsed = uuid.safeParse(leaderId);
  if (!parsed.success) return { ok: false, error: 'Choose a team first.' };
  return { ok: true, profile: auth.profile, leaderId: parsed.data };
}

/** The person must report to this leader and hold an operational role. Read with the caller's session. */
async function loadMember(id: unknown, leaderId: string) {
  if (!uuid.safeParse(id).success) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from('profiles').select('id, role, manager_id').eq('id', id as string).maybeSingle();
  if (error) {
    console.error('[team] loadMember', error.code ?? '', error.message);
    return null;
  }
  if (!data || data.manager_id !== leaderId || !isTeamRole(data.role)) return null;
  return data;
}

const addSchema = teamMemberSchema.extend({ permissions: permissionsSchema.optional(), leaderId: z.string().optional() });

export async function addTeamMember(input: unknown): Promise<ActionResult<{ id: string }>> {
  const sanitized =
    input && typeof input === 'object' && 'password' in input
      ? { ...(input as Record<string, unknown>), password: sanitizeResetPassword((input as Record<string, unknown>).password) }
      : input;
  const parsed = addSchema.safeParse(sanitized);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Review the highlighted fields.' };
  const g = await gate(parsed.data.leaderId);
  if (!g.ok) return g;
  const e = parsed.data;

  const supabase = await createClient();
  const { data: leader } = await supabase.from('profiles').select('id, role, department, organisation').eq('id', g.leaderId).in('role', ['manager', 'super_admin']).maybeSingle();
  if (!leader) return { ok: false, error: 'That team does not exist.' };
  if (e.role === 'marketing_staff' && !canAddMarketing(leader.department, g.profile.role === 'manager' ? g.profile.permissions : undefined)) {
    return { ok: false, error: 'Digital Marketing staff are added in the Sales & Marketing team by someone who has “Product images & banners”.' };
  }

  const { data: existing } = await supabase.from('profiles').select('id').eq('employee_code', e.employee_code).maybeSingle();
  if (existing) return { ok: false, error: `${e.employee_code} already has an account.` };

  const admin = createAdminClient();
  const { data: created, error } = await admin.auth.admin.createUser({
    email: employeeEmail(e.employee_code),
    password: e.password,
    email_confirm: true,
    user_metadata: { employee_code: e.employee_code },
  });
  if (error || !created.user) return { ok: false, error: formatAuthPasswordError(error, 'reset', 'team-add') };

  // The caller's session writes the profile, so RLS and the guard trigger decide (a manager cannot hand out a flag they lack).
  const { error: profileError } = await supabase.from('profiles').insert({
    id: created.user.id,
    employee_code: e.employee_code,
    full_name: e.full_name,
    phone: e.phone || null,
    designation: e.designation || null,
    department: leader.department,
    organisation: e.organisation || leader.organisation || null,
    doj: e.doj || null,
    blood_group: e.blood_group || null,
    emergency_phone: e.emergency_phone || null,
    role: e.role,
    manager_id: g.leaderId,
    permissions: e.permissions ?? {},
    approval_status: 'APPROVED',
    is_active: true,
  });
  if (profileError) {
    await admin.auth.admin.deleteUser(created.user.id);
    return { ok: false, error: profileError.message };
  }
  // The typed password is temporary. Only the service role may set the flag, and only now that RLS accepted the profile.
  const { error: flagError } = await admin.from('profiles').update({ must_change_password: true }).eq('id', created.user.id);
  if (flagError) {
    await admin.auth.admin.deleteUser(created.user.id);
    return { ok: false, error: 'Unable to create the login. Please try again.' };
  }

  revalidatePath('/team');
  revalidatePath('/pending');
  revalidatePath('/admin/staff-media');
  revalidatePath('/admin/employees');
  revalidatePath('/', 'layout');
  return { ok: true, data: { id: created.user.id } };
}

export async function setMemberActive(id: string, active: boolean, leaderId?: string): Promise<ActionResult> {
  const g = await gate(leaderId);
  if (!g.ok) return g;
  if (!(await loadMember(id, g.leaderId))) return { ok: false, error: 'That person is not on your team.' };

  const supabase = await createClient();
  const { data, error } = await supabase.from('profiles').update({ is_active: active }).eq('id', id).eq('manager_id', g.leaderId).select('id');
  if (error) return { ok: false, error: dbMessage(error) };
  if (!data?.length) return { ok: false, error: 'That person is not on your team.' };

  // Ban also revokes refresh tokens, so a deactivated phone is signed out at its next refresh.
  const { error: banError } = await createAdminClient().auth.admin.updateUserById(id, { ban_duration: active ? 'none' : BAN_FOREVER });
  if (banError) return { ok: false, error: banError.message };

  revalidatePath('/team');
  revalidatePath('/pending');
  revalidatePath('/admin/staff-media');
  revalidatePath('/admin/employees');
  revalidatePath('/', 'layout');
  return { ok: true };
}

/** Optional ID photo and phone opt-in on a direct report's public ID card (never regular staff self-upload). */
export async function setMemberCard(id: string, change: unknown, leaderId?: string): Promise<ActionResult> {
  const g = await gate(leaderId);
  if (!g.ok) return g;
  if (!(await loadMember(id, g.leaderId))) return { ok: false, error: 'That person is not on your team.' };
  const parsed = z
    .strictObject({
      avatar_path: z.string().max(200).nullable().optional(),
      show_phone_on_card: z.boolean().optional(),
      show_emergency_on_card: z.boolean().optional(),
    })
    .safeParse(change);
  if (!parsed.success) return { ok: false, error: 'That card update is not valid.' };
  if (parsed.data.avatar_path && !parsed.data.avatar_path.startsWith(`${id}/`)) {
    return { ok: false, error: 'That photo is not valid.' };
  }
  const res = await writeCardChange(id, parsed.data, g.leaderId);
  if (res.ok) {
    revalidatePath('/team');
    revalidatePath('/pending');
    revalidatePath('/admin/staff-media');
    revalidatePath('/admin/employees');
    revalidatePath('/', 'layout');
  }
  return res;
}

/** Permanent ID card replacement is Owner-only (migration 061) so managers cannot accidentally break a 5-year PVC card. */
export async function renewMemberCard(_id: string, _leaderId?: string): Promise<ActionResult> {
  void _id;
  void _leaderId;
  return { ok: false, error: 'Only the owner can replace a permanent ID card QR (Admin → Permanent ID cards).' };
}

export async function resetMemberPassword(id: string, newPassword: string, leaderId?: string): Promise<ActionResult> {
  const g = await gate(leaderId);
  if (!g.ok) return g;
  const pw = parseResetPassword(newPassword);
  if (!pw.ok) return { ok: false, error: pw.error };
  if (!(await loadMember(id, g.leaderId))) return { ok: false, error: 'That person is not on your team.' };

  const admin = createAdminClient();
  const { error } = await admin.auth.admin.updateUserById(id, { password: pw.password });
  if (error) return { ok: false, error: formatAuthPasswordError(error, 'reset', 'team-reset') };
  // Service role, only after loadMember proved the person is on this team.
  const { data: person, error: flagError } = await admin.from('profiles').update({ must_change_password: true }).eq('id', id).select('employee_code').maybeSingle();
  if (flagError) return { ok: false, error: 'The password was reset, but a new-password prompt was not set. Please try again.' };
  if (person?.employee_code) {
    try {
      await clearFailures(signInKey(person.employee_code));
    } catch (err) {
      console.error('[staff] clear login failures', err);
    }
  }
  return { ok: true };
}

/**
 * Unbinds a direct report's phone or PC (new handset, cleared browser data). A manager reaches only their own team:
 * `gate` fixes the team to the caller, and `loadMember` refuses anyone else, the owner and managers included.
 */
export async function resetTeamMemberDevice(id: string, removePasskeys = false, leaderId?: string): Promise<ActionResult> {
  const g = await gate(leaderId);
  if (!g.ok) return g;
  if (!uuid.safeParse(id).success || !z.boolean().safeParse(removePasskeys).success) return { ok: false, error: 'That request is not valid.' };
  if (!(await loadMember(id, g.leaderId))) return { ok: false, error: 'That person is not on your team.' };

  const failure = await resetPersonalDevice(id, removePasskeys);
  // Also after a part failure: the device may already be gone.
  revalidatePath('/team');
  revalidatePath('/admin/employees');
  if (failure) return { ok: false, error: failure };

  const { data: person } = await createAdminClient().from('profiles').select('employee_code').eq('id', id).maybeSingle();
  if (person?.employee_code) await clearFailures(signInKey(person.employee_code));
  return { ok: true };
}

/** Feature switches. Sends the full set of ten flags; the trigger refuses any flag the manager does not hold themselves. */
export async function setMemberPermissions(id: string, permissions: unknown, leaderId?: string): Promise<ActionResult> {
  const g = await gate(leaderId);
  if (!g.ok) return g;
  const parsed = permissionsSchema.safeParse(permissions);
  if (!parsed.success) return { ok: false, error: 'This permission could not be found. Refresh the page and try again.' };
  const member = await loadMember(id, g.leaderId);
  if (!member) return { ok: false, error: 'That person is not on your team.' };

  const complete = Object.fromEntries(PERMISSIONS.map((k) => [k, parsed.data[k] === true])) as PermissionSet;
  const supabase = await createClient();
  const { data, error } = await supabase.from('profiles').update({ permissions: complete }).eq('id', id).eq('manager_id', g.leaderId).select('id');
  if (error) return { ok: false, error: dbMessage(error) };
  if (!data?.length) return { ok: false, error: 'That person is not on your team.' };

  revalidatePath('/team');
  return { ok: true };
}
