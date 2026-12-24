'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorize } from '@/lib/auth/session';
import { AWAITING_UPDATE, dbMessage, type DbError } from '@/lib/db-messages';
import { accessKeySchema, type AccessKeyInput } from '@/lib/mcp/key-input';
import { createToken } from '@/lib/mcp/token';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';

const failure = (error: DbError, fallback: string) => (error.code === 'PGRST205' || error.code === '42P01' ? AWAITING_UPDATE : dbMessage(error, fallback, 'ai access'));

/** The plain key is in this one answer and nowhere else: only its hash and first characters are stored. Written on the owner's session. */
export async function createAccessKey(input: AccessKeyInput): Promise<ActionResult<{ token: string }>> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = accessKeySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Review the highlighted fields.' };

  const { token, prefix, hash } = createToken();
  const supabase = await createClient();
  const { error } = await supabase
    .from('mcp_access_tokens')
    .insert({ label: parsed.data.label, scope: parsed.data.scope, token_prefix: prefix, token_hash: hash, created_by: auth.profile.id });
  if (error) return { ok: false, error: failure(error, 'The access key could not be created. Try again.') };
  revalidatePath('/admin/ai-access');
  return { ok: true, data: { token } };
}

/** For good: a revoked key cannot be switched on again. It stops at the assistant's next request. */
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
