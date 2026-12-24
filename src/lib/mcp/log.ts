import 'server-only';
import type { Activity } from '@/lib/mcp/activity';
import { scrubText } from '@/lib/mcp/scrub';
import { callQuietly } from '@/lib/mcp/data';

const SUMMARY_MAX = 240;
/** What may be written down: no key, no long secret, no amount and no contact detail. Postgres cleans it again. */
export function safeSummary(text: string): string {
  const clean = scrubText(
    text
      .replace(/indf_mcp_\S*/gi, '[key]')
      .replace(/bearer\s+\S+/gi, '[key]')
      .replace(/[0-9a-f]{32,}/gi, '[key]'),
  );
  return clean.length > SUMMARY_MAX ? `${clean.slice(0, SUMMARY_MAX - 1).trimEnd()}…` : clean;
}

/** One line in the owner's Activity log. Runs after the answer has left, and a failure only reaches the server log. */
export const logActivity = (tokenHash: string, a: Activity): Promise<void> =>
  callQuietly('mcp_log_activity', { p_token_hash: tokenHash, p_tool: a.tool, p_summary: safeSummary(a.summary), p_result_count: a.count, p_outcome: a.outcome });

/** A key over its limit is written down once a minute, not once per refused call. */
const limited = new Map<string, number>();
export async function logRateLimited(tokenHash: string, tool: string, now = Date.now()): Promise<void> {
  if (now - (limited.get(tokenHash) ?? -Infinity) < 60_000) return;
  if (limited.size > 500) limited.clear();
  limited.set(tokenHash, now);
  await logActivity(tokenHash, { tool, summary: '', count: null, outcome: 'rate_limited' });
}
