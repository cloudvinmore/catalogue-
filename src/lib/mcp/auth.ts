import 'server-only';
import { clientIp, rateLimit, rateLimitPeek, recordHit } from '@/lib/rate-limit';
import { verifyKey } from '@/lib/mcp/data';
import { isMcpScope, type McpScope } from '@/lib/mcp/scopes';
import { bearerToken, hashToken } from '@/lib/mcp/token';

const MINUTE = 60_000;
export const KEY_LIMIT = 60;
const BAD_KEY_LIMIT = 30;

export type McpCaller = { keyId: string; scope: McpScope; tokenHash: string };
export type AuthResult = { ok: true; caller: McpCaller } | { ok: false; status: 401 | 429 | 503; retryAfterSec?: number; /** Set when a working key is over its limit. */ tokenHash?: string };

/**
 * Keys that worked on this instance. Only decides who is still looked up once an address has sent too many wrong keys: many people
 * share the address of a hosted assistant, and a stranger's wrong keys must not shut out ours. Never a reason to let a key in.
 */
const worked = new Set<string>();

/** Looks the key up on every request, so a revoked key stops at once. Any doubt is a refusal. */
export async function authenticate(headers: Headers, verify: typeof verifyKey = verifyKey): Promise<AuthResult> {
  const token = bearerToken(headers);
  if (!token) return { ok: false, status: 401 };
  const tokenHash = hashToken(token);
  const badKeys = `mcp-bad:${clientIp(headers)}`;
  if (!worked.has(tokenHash)) {
    const limit = rateLimitPeek(badKeys, BAD_KEY_LIMIT, MINUTE);
    if (!limit.ok) return { ok: false, status: 429, retryAfterSec: limit.retryAfterSec };
  }

  let row: Awaited<ReturnType<typeof verifyKey>>;
  try {
    row = await verify(tokenHash);
  } catch {
    return { ok: false, status: 503 };
  }
  if (!row || !isMcpScope(row.scope)) {
    worked.delete(tokenHash);
    recordHit(badKeys);
    return { ok: false, status: 401 };
  }
  if (worked.size > 500) worked.clear();
  worked.add(tokenHash);

  const limit = rateLimit(`mcp-key:${row.id}`, KEY_LIMIT, MINUTE);
  if (!limit.ok) return { ok: false, status: 429, retryAfterSec: limit.retryAfterSec, tokenHash };
  return { ok: true, caller: { keyId: row.id, scope: row.scope, tokenHash } };
}
