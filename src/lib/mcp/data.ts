import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

/** The functions of migrations 066 and 067, and nothing else: this list is the whole reach of /api/mcp into the database. */
export const MCP_FUNCTIONS = [
  'mcp_verify_token', 'mcp_touch_token', 'mcp_catalogue_taxonomy', 'mcp_catalogue_search', 'mcp_catalogue_products',
  'mcp_sales_briefing', 'mcp_pending_summary', 'mcp_complaints_summary', 'mcp_demand_summary',
  'mcp_catalogue_health', 'mcp_log_activity',
] as const;
export type McpFunction = (typeof MCP_FUNCTIONS)[number];

/** `gone` = the key stopped working; `scope` = the key may not do this; `failed` = anything else (the detail is in the server log). */
export class McpDataError extends Error {
  constructor(readonly reason: 'gone' | 'scope' | 'failed') {
    super(reason);
  }
}

export type McpRpc = <T>(fn: Exclude<McpFunction, 'mcp_verify_token' | 'mcp_touch_token' | 'mcp_log_activity'>, args?: Record<string, unknown>) => Promise<T>;

async function call(fn: McpFunction, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await createAdminClient().rpc(fn, args);
  if (!error) return data;
  if (error.code === '28000') throw new McpDataError('gone');
  if (error.code === '42501' && /cannot open (owner )?briefings/.test(error.message)) throw new McpDataError('scope');
  console.error(`[mcp] ${fn}`, error.code ?? '', error.message);
  throw new McpDataError('failed');
}

/** Reads for one key. Its hash goes with every call, so Postgres checks the key and its scope again each time. */
export const rpcFor = (tokenHash: string): McpRpc =>
  async <T>(fn: McpFunction, args: Record<string, unknown> = {}) => (await call(fn, { ...args, p_token_hash: tokenHash })) as T;

export const verifyKey = (tokenHash: string) => call('mcp_verify_token', { p_token_hash: tokenHash }) as Promise<{ id: string; scope: string } | null>;

/** "Last used". Postgres writes at most once in five minutes; this instance does not even ask more often. Never throws. */
const touched = new Map<string, number>();
export async function touchKey(tokenHash: string): Promise<void> {
  const now = Date.now();
  if (now - (touched.get(tokenHash) ?? 0) < 5 * 60_000) return;
  if (touched.size > 500) touched.clear();
  touched.set(tokenHash, now);
  await call('mcp_touch_token', { p_token_hash: tokenHash }).catch(() => touched.delete(tokenHash));
}

/** For what must never hold up or break an answer. The error is already in the server log. */
export const callQuietly = (fn: McpFunction, args: Record<string, unknown>): Promise<void> => call(fn, args).then(() => undefined, () => undefined);
