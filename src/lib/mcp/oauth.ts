import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { isMcpScope, type McpScope } from '@/lib/mcp/scopes';
import { createToken } from '@/lib/mcp/token';

/*
 * The ChatGPT sign-in (067). ChatGPT cannot be given an access key, so the person signs in to INDFURN and taps Allow, and ChatGPT then
 * receives a key of its own: same table, same scopes, same limits, same log, revoked the same way.
 *
 * OAuth 2.1 authorization code with PKCE (S256), public client, no registration and no other client than ChatGPT:
 *   /.well-known/oauth-protected-resource[/api/mcp]  what is protected and who signs people in
 *   /.well-known/oauth-authorization-server          where to do it
 *   /account/ai-access/connect                       the Allow screen, for a signed-in person with approved access
 *   /api/ai/oauth/token                              one code, once, for one key
 * https://developers.openai.com/apps-sdk/build/auth
 */
export const RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource/api/mcp';
export const CONSENT_PATH = '/account/ai-access/connect';
export const TOKEN_PATH = '/api/ai/oauth/token';
const OAUTH_SCOPE = 'catalogue:read';

export const resourceOf = (origin: string) => `${origin}/api/mcp`;

export const protectedResource = (origin: string) => ({
  resource: resourceOf(origin),
  authorization_servers: [origin],
  scopes_supported: [OAUTH_SCOPE],
  bearer_methods_supported: ['header'],
  resource_name: 'INDFURN catalogue',
});

export const authorizationServer = (origin: string) => ({
  issuer: origin,
  authorization_endpoint: `${origin}${CONSENT_PATH}`,
  token_endpoint: `${origin}${TOKEN_PATH}`,
  response_types_supported: ['code'],
  response_modes_supported: ['query'],
  grant_types_supported: ['authorization_code'],
  code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['none'],
  scopes_supported: [OAUTH_SCOPE],
  client_id_metadata_document_supported: true,
  // `iss` goes back with every answer, so ChatGPT uses its one stable client and address.
  authorization_response_iss_parameter_supported: true,
});

/** ChatGPT and nobody else: its stable pair, or the pair that carries one connection's id. The address must belong to the client. */
export function isChatGpt(clientId: string, redirectUri: string): boolean {
  if (clientId === 'https://chatgpt.com/oauth/client.json') return redirectUri === 'https://chatgpt.com/connector_platform_oauth_redirect';
  const own = /^https:\/\/chatgpt\.com\/oauth\/([\w-]{1,120})\/client\.json$/.exec(clientId);
  return own !== null && redirectUri === `https://chatgpt.com/connector/oauth/${own[1]}`;
}

export type AuthorizeRequest = { clientId: string; redirectUri: string; codeChallenge: string; resource: string; state: string | null };
export type AuthorizeResult =
  | { ok: true; request: AuthorizeRequest }
  /** `back` = safe to return to with this error; without it the address is not ChatGPT's and nobody is sent there. */
  | { ok: false; back: string | null };

type Given = Record<string, string | string[] | undefined>;

export function readAuthorizeRequest(params: Given, origin: string): AuthorizeResult {
  const one = (name: string): string | null => (typeof params[name] === 'string' ? params[name] : null);
  const clientId = one('client_id') ?? '';
  const redirectUri = one('redirect_uri') ?? '';
  const state = one('state');
  if (!isChatGpt(clientId, redirectUri) || (state !== null && state.length > 2000)) return { ok: false, back: null };
  const refuse = (error: string): AuthorizeResult => ({ ok: false, back: answerUrl(redirectUri, origin, state, { error }) });
  if (one('response_type') !== 'code') return refuse('unsupported_response_type');
  const codeChallenge = one('code_challenge') ?? '';
  if (one('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(codeChallenge)) return refuse('invalid_request');
  const resource = one('resource') ?? resourceOf(origin);
  if (resource !== resourceOf(origin)) return refuse('invalid_target');
  return { ok: true, request: { clientId, redirectUri, codeChallenge, resource, state } };
}

/** The way back to ChatGPT, with a code or an error. Both carry `iss`. */
export function answerUrl(redirectUri: string, origin: string, state: string | null, answer: { code: string } | { error: string }): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(answer)) url.searchParams.set(k, v);
  if (state !== null) url.searchParams.set('state', state);
  url.searchParams.set('iss', origin);
  return url.toString();
}

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8');
export function createCode(): { code: string; hash: string } {
  const code = randomBytes(32).toString('hex');
  return { code, hash: sha256(code).digest('hex') };
}
export const challengeOf = (verifier: string): string => sha256(verifier).digest('base64url');

export type TokenAnswer = { status: number; body: Record<string, string> };
const refused = (error: string, status = 400): TokenAnswer => ({ status, body: { error } });

type ExchangeArgs = {
  p_code_hash: string; p_client_id: string; p_redirect_uri: string; p_code_challenge: string; p_resource: string; p_token_prefix: string; p_token_hash: string;
};
/** The one call this route makes with the service role. Postgres spends the code, checks the person again and stores the new key's hash. */
async function exchange(args: ExchangeArgs): Promise<{ scope: McpScope } | null> {
  const { data, error } = await createAdminClient().rpc('ai_oauth_exchange', args);
  if (error) throw new Error(`${error.code ?? ''} ${error.message}`);
  return data && isMcpScope(data.scope) ? { scope: data.scope } : null;
}

export async function redeemCode(form: URLSearchParams, origin: string): Promise<TokenAnswer> {
  if (form.get('grant_type') !== 'authorization_code') return refused('unsupported_grant_type');
  const clientId = form.get('client_id') ?? '';
  const redirectUri = form.get('redirect_uri') ?? '';
  if (!isChatGpt(clientId, redirectUri)) return refused('invalid_client', 401);
  const code = form.get('code') ?? '';
  const verifier = form.get('code_verifier') ?? '';
  if (!/^[0-9a-f]{64}$/.test(code) || !/^[\w.~-]{43,128}$/.test(verifier)) return refused('invalid_grant');
  const resource = form.get('resource') ?? resourceOf(origin);
  if (resource !== resourceOf(origin)) return refused('invalid_target');
  const { token, prefix, hash } = createToken();
  try {
    const made = await exchange({
      p_code_hash: sha256(code).digest('hex'), p_client_id: clientId, p_redirect_uri: redirectUri, p_code_challenge: challengeOf(verifier), p_resource: resource, p_token_prefix: prefix, p_token_hash: hash,
    });
    if (!made) return refused('invalid_grant');
  } catch (e) {
    console.error('[ai sign-in]', e instanceof Error ? e.message : e);
    return refused('server_error', 500);
  }
  return { status: 200, body: { access_token: token, token_type: 'Bearer', scope: OAUTH_SCOPE } };
}
