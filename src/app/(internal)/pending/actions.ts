'use server';

import { revalidatePath } from 'next/cache';
import { employeeEmail } from '@/lib/auth/employee';
import { sanitizeResetPassword } from '@/lib/auth/password-reset';
import { formatAuthPasswordError } from '@/lib/auth/password-strength';
import { canAddMarketing, canManageTeam, canSubmitStaffRequests } from '@/lib/auth/permissions';
import { authorize, authorizeStaffPhotos } from '@/lib/auth/session';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import { removeMedia } from '@/lib/storage-urls';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { approveStaffRequestSchema, rejectStaffRequestSchema, staffRequestSchema } from '@/lib/validation/employee';
import type { ActionResult } from '@/lib/utils';
import { dbMessage } from '@/lib/db-messages';

/*
 * New staff, two ways round (migration 018). Graphics submits a person with a photo: nothing but a row and a file. The manager
 * it names (or the owner) approves it, and only then does an account exist. Every table write runs on the caller's session, so
 * RLS, the staff_requests functions and the profile guard trigger decide. The service role creates the login (as the team
 * console does) and moves the reviewed portrait, which a manager has no storage right to write.
 */

/** The migration's own refusals are sentences people can read; anything else is not. */
function readable(error: { code?: string; message: string }, fallback: string): string {
  return dbMessage(error, fallback, 'staff requests');
}

export async function submitStaffRequest(input: unknown): Promise<ActionResult> {
  const auth = await authorizeStaffPhotos();
  if (!auth.ok) return auth;
  if (!canSubmitStaffRequests(auth.profile)) return { ok: false, error: 'New staff requests are sent by Graphics or the owner.' };
  const parsed = staffRequestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Review the highlighted fields.' };

  const supabase = await createClient();
  const { error } = await supabase.rpc('submit_staff_request', { p_request: parsed.data });
  if (error) {
    // The browser uploads first, so a refused request must not leave its portrait behind. Never remove one a stored request uses.
    const { data: stored } = await supabase.from('staff_requests').select('id').eq('id', parsed.data.id).maybeSingle();
    if (!stored) await removeMedia(supabase, STAFF_AVATAR_BUCKET, [parsed.data.avatar_path]);
    return { ok: false, error: readable(error, 'Unable to send the request.') };
  }
  revalidatePath('/', 'layout');
  return { ok: true };
}

/** Approve & Create: the login, the profile under that manager, the portrait, then the request is closed. */
export async function approveStaffRequest(input: unknown): Promise<ActionResult<{ warning: string | null }>> {
  const auth = await authorize(['super_admin', 'manager']);
  if (!auth.ok) return auth;
  if (!canManageTeam(auth.profile)) return { ok: false, error: 'Your account cannot manage a team.' };
  const sanitized =
    input && typeof input === 'object' && 'password' in input
      ? { ...(input as Record<string, unknown>), password: sanitizeResetPassword((input as Record<string, unknown>).password) }
      : input;
  const parsed = approveStaffRequestSchema.safeParse(sanitized);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Review the highlighted fields.' };
  const { id, role, password, permissions } = parsed.data;
  const asManager = auth.profile.role === 'manager';

  const supabase = await createClient();
  const { data: request } = await supabase.from('staff_requests').select('*').eq('id', id).eq('status', 'PENDING').maybeSingle();
  if (!request || (asManager && request.target_manager_id !== auth.profile.id)) return { ok: false, error: 'That request is not waiting for you.' };

  const { data: leader } = await supabase.from('profiles').select('id, department, organisation').eq('id', request.target_manager_id).eq('role', 'manager').maybeSingle();
  if (!leader) return { ok: false, error: 'The chosen manager is no longer a manager. Reject this and ask for it to be sent again.' };
  if (role === 'marketing_staff' && !canAddMarketing(leader.department, asManager ? auth.profile.permissions : undefined)) {
    return { ok: false, error: 'Digital Marketing staff are added in the Sales & Marketing team by someone who has “Product images & banners”.' };
  }
  const code = request.employee_code as string;
  const { data: existing } = await supabase.from('profiles').select('id').eq('employee_code', code).maybeSingle();
  if (existing) return { ok: false, error: `${code} already has an account.` };

  const admin = createAdminClient();
  const { data: created, error } = await admin.auth.admin.createUser({ email: employeeEmail(code), password, email_confirm: true, user_metadata: { employee_code: code } });
  if (error || !created.user) return { ok: false, error: formatAuthPasswordError(error, 'reset', 'staff-request-approve') };
  const uid = created.user.id;
  const undo = async (message: string) => {
    await admin.auth.admin.deleteUser(uid);
    return { ok: false as const, error: message };
  };

  const { error: profileError } = await supabase.from('profiles').insert({
    id: uid,
    employee_code: code,
    full_name: request.full_name,
    phone: request.phone,
    designation: request.designation,
    department: leader.department,
    organisation: request.organisation || leader.organisation || null,
    show_phone_on_card: request.show_phone_on_card,
    role,
    manager_id: leader.id,
    permissions,
    approval_status: 'APPROVED',
    is_active: true,
  });
  if (profileError) return undo(profileError.message);
  const { error: flagError } = await admin.from('profiles').update({ must_change_password: true }).eq('id', uid);
  if (flagError) return undo('Unable to create the login. Please try again.');
  const { error: closeError } = await supabase.rpc('complete_staff_request', { p_id: id, p_profile_id: uid });
  if (closeError) return undo(readable(closeError, 'Unable to close the request. Please try again.'));

  // The account stands even if the portrait does not copy: the person then shows on the Graphics list again.
  let warning: string | null = null;
  const from = request.avatar_path as string | null;
  if (from) {
    const bucket = admin.storage.from(STAFF_AVATAR_BUCKET);
    const { data: file } = await bucket.download(from);
    const extension = file?.type === 'image/jpeg' ? 'jpg' : file?.type === 'image/png' ? 'png' : 'webp';
    const to = `${uid}/${Date.now()}.${extension}`;
    let copied = false;
    if (file && !(await bucket.upload(to, file, { contentType: file.type || 'image/webp', cacheControl: '31536000', upsert: false })).error) {
      copied = !(await admin.from('profiles').update({ avatar_path: to }).eq('id', uid)).error;
      if (copied) await bucket.remove([from]);
      else await bucket.remove([to]);
    }
    if (!copied) warning = 'The account is ready, but the photo did not copy. It is back on the Graphics list to add.';
  }

  revalidatePath('/', 'layout');
  return { ok: true, data: { warning } };
}

export async function rejectStaffRequest(input: unknown): Promise<ActionResult> {
  const auth = await authorize(['super_admin', 'manager']);
  if (!auth.ok) return auth;
  if (!canManageTeam(auth.profile)) return { ok: false, error: 'Your account cannot manage a team.' };
  const parsed = rejectStaffRequestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the note.' };

  const supabase = await createClient();
  // The function checks that this request is the caller's to review, and hands back the portrait's path.
  const { data: path, error } = await supabase.rpc('reject_staff_request', { p_id: parsed.data.id, p_note: parsed.data.note });
  if (error) return { ok: false, error: readable(error, 'The request was not rejected.') };
  if (path) await createAdminClient().storage.from(STAFF_AVATAR_BUCKET).remove([path as string]);
  revalidatePath('/', 'layout');
  return { ok: true };
}
