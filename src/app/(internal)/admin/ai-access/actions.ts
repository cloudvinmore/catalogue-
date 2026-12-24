'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorize } from '@/lib/auth/session';
import { AWAITING_UPDATE, dbMessage, type DbError } from '@/lib/db-messages';
import { accessKeySchema, decisionSchema, grantAccessSchema, type AccessKeyInput, type DecisionInput, type GrantAccessInput } from '@/lib/mcp/key-input';
import { createToken } from '@/lib/mcp/token';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';

const failure = (error: DbError, fallback: string) => (error.code === 'PGRST205' || error.code === '42P01' ? AWAITING_UPDATE : dbMessage(error, fallback, 'ai access'));
const REVIEW = 'Review the highlighted fields.';

/** The owner's own key. The plain key is in this one answer and nowhere else: only its hash and first characters are stored. Written on the owner's session. */
export async function createAccessKey(input: AccessKeyInput): Promise<ActionResult<{ token: string }>> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = accessKeySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? REVIEW };

  const { token, prefix, hash } = createToken();
  const supabase = await createClient();
  const { error } = await supabase
    .from('mcp_access_tokens')
    .insert({ label: parsed.data.label, scope: parsed.data.scope, token_prefix: prefix, token_hash: hash, created_by: auth.profile.id });
  if (error) return { ok: false, error: failure(error, 'The access key could not be created. Try again.') };
  revalidatePath('/admin/ai-access');
  return { ok: true, data: { token } };
}

/** Access for a manager. No key is made here: the manager activates it on their own screen, so none is ever passed on. */
export async function grantAccess(input: GrantAccessInput): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = grantAccessSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? REVIEW };

  const supabase = await createClient();
  const { error } = await supabase.rpc('grant_ai_access', { p_profile: parsed.data.profileId, p_scope: parsed.data.scope, p_note: parsed.data.note || null });
  if (error) return { ok: false, error: failure(error, 'Access could not be given. Try again.') };
  revalidatePath('/admin/ai-access');
  return { ok: true };
}

/** Approve or decline a request, or take back an approval that was not activated yet. Postgres checks the person's role again. */
export async function decideRequest(input: DecisionInput): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = decisionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? REVIEW };
  const { id, decision, note } = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from('ai_access_requests')
    .update({ status: decision, decided_by: auth.profile.id, decided_at: new Date().toISOString(), decision_note: note || null })
    .eq('id', id)
    .eq('status', decision === 'revoked' ? 'approved' : 'pending')
    .select('id');
  if (error) return { ok: false, error: failure(error, 'The decision could not be saved. Try again.') };
  if (!data?.length) return { ok: false, error: 'This request has already changed. The list is now up to date.' };
  revalidatePath('/admin/ai-access');
  return { ok: true };
}

/** For good: a revoked key cannot be switched on again. It stops at the assistant's next request. A manager's key takes their approval with it. */
export async function revokeAccessKey(id: string): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return { ok: false, error: 'This access key could not be found. Reload the page.' };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from('mcp_access_tokens')
    .update({ revoked_at: new Date().toISOString(), revoked_by: auth.profile.id })
    .eq('id', parsed.data)
    .is('revoked_at', null)
    .select('id');
  if (error) return { ok: false, error: failure(error, 'The access key could not be revoked. Try again.') };
  if (!data?.length) return { ok: false, error: 'This access key is already revoked. Reload the page.' };
  revalidatePath('/admin/ai-access');
  return { ok: true };
}
