'use server';

import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorize } from '@/lib/auth/session';
import { AWAITING_UPDATE, dbMessage, NO_PERMISSION, type DbError } from '@/lib/db-messages';
import { canRequestAiAccess, requestableScopes } from '@/lib/mcp/access';
import { accessRequestSchema, type AccessRequestInput } from '@/lib/mcp/key-input';
import { answerUrl, createCode, readAuthorizeRequest, type AuthorizeRequest } from '@/lib/mcp/oauth';
import { requestOrigin } from '@/lib/mcp/origin';
import { isMcpScope, type McpScope } from '@/lib/mcp/scopes';
import { createToken } from '@/lib/mcp/token';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';

const failure = (error: DbError, fallback: string) => (error.code === 'PGRST205' || error.code === '42P01' ? AWAITING_UPDATE : dbMessage(error, fallback, 'ai access'));

/** A manager, or the warehouse desk. Row security and the functions decide again. */
async function authorizeRequester() {
  const auth = await authorize(['manager', 'ops_staff']);
  if (!auth.ok) return auth;
  return canRequestAiAccess(auth.profile) ? auth : { ok: false as const, error: NO_PERMISSION };
}

export async function requestAccess(input: AccessRequestInput): Promise<ActionResult> {
  const auth = await authorizeRequester();
  if (!auth.ok) return auth;
  const parsed = accessRequestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Review the highlighted fields.' };
  if (!requestableScopes(auth.profile).includes(parsed.data.scope)) return { ok: false, error: NO_PERMISSION };

  const supabase = await createClient();
  const { error } = await supabase.from('ai_access_requests').insert({ requester_id: auth.profile.id, requested_scope: parsed.data.scope, note: parsed.data.note });
  if (error?.code === '23505') return { ok: false, error: 'You already have a request open.' };
  if (error) return { ok: false, error: failure(error, 'Your request could not be sent. Try again.') };
  revalidatePath('/account/ai-access');
  return { ok: true };
}

/** Opens the key once, on the screen of the person it belongs to. Only its hash is stored, and nobody else ever sees it. */
export async function activateAccess(requestId: string): Promise<ActionResult<{ token: string; scope: McpScope }>> {
  const auth = await authorizeRequester();
  if (!auth.ok) return auth;
  const id = z.uuid().safeParse(requestId);
  if (!id.success) return { ok: false, error: 'This access could not be found. Refresh the page.' };

  const { token, prefix, hash } = createToken();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('claim_approved_ai_request', { p_request_id: id.data, p_token_prefix: prefix, p_token_hash: hash });
  if (error) return { ok: false, error: failure(error, 'Your key could not be opened. Try again.') };
  const scope = (data as { scope?: unknown } | null)?.scope;
  if (!isMcpScope(scope)) return { ok: false, error: 'Your key could not be opened. Refresh the page.' };
  revalidatePath('/account/ai-access');
  return { ok: true, data: { token, scope } };
}

/**
 * "Allow" on the ChatGPT screen: a one-time code, valid for five minutes, and the address that takes it back to ChatGPT. What was
 * asked is checked again from the start. Postgres takes a manager's scope from their own approval, whatever this call says.
 */
export async function allowChatGpt(asked: AuthorizeRequest, scope: McpScope): Promise<ActionResult<{ url: string }>> {
  const auth = await authorize(['super_admin', 'manager', 'ops_staff']);
  if (!auth.ok) return auth;
  if (auth.profile.role !== 'super_admin' && !canRequestAiAccess(auth.profile)) return { ok: false, error: NO_PERMISSION };
  const given = z
    .object({ clientId: z.string().max(300), redirectUri: z.string().max(300), codeChallenge: z.string().max(64), resource: z.string().max(300), state: z.string().max(2000).nullable() })
    .safeParse(asked);
  const origin = requestOrigin(await headers());
  const check = given.success
    ? readAuthorizeRequest(
        {
          response_type: 'code',
          client_id: given.data.clientId,
          redirect_uri: given.data.redirectUri,
          code_challenge: given.data.codeChallenge,
          code_challenge_method: 'S256',
          resource: given.data.resource,
          ...(given.data.state === null ? {} : { state: given.data.state }),
        },
        origin,
      )
    : null;
  if (!check?.ok) return { ok: false, error: 'This sign-in has expired. Start again from ChatGPT.' };

  const { code, hash } = createCode();
  const r = check.request;
  const supabase = await createClient();
  const { error } = await supabase.rpc('ai_oauth_issue_code', {
    p_code_hash: hash,
    p_scope: isMcpScope(scope) ? scope : null,
    p_client_id: r.clientId,
    p_redirect_uri: r.redirectUri,
    p_code_challenge: r.codeChallenge,
    p_resource: r.resource,
  });
  if (error) return { ok: false, error: failure(error, 'ChatGPT could not be connected. Try again.') };
  return { ok: true, data: { url: answerUrl(r.redirectUri, origin, r.state, { code }) } };
}
