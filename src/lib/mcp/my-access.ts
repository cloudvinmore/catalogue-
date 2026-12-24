import 'server-only';
import { isChannel, type Channel } from '@/lib/mcp/activity';
import { isMcpScope, type McpScope, type RequestScope } from '@/lib/mcp/scopes';
import { createClient } from '@/lib/supabase/server';

export type MyKey = { id: string; prefix: string; channel: Channel; createdAt: string; lastUsedAt: string | null };
export type MyRequest = {
  id: string;
  scope: RequestScope;
  note: string | null;
  status: 'pending' | 'approved' | 'declined' | 'claimed' | 'revoked';
  createdAt: string;
  decisionNote: string | null;
  keys: MyKey[];
};

type DbKey = { id: string; prefix: string; channel: string; created_at: string; last_used_at: string | null };
type DbRequest = { id: string; scope: McpScope; note: string | null; status: MyRequest['status']; created_at: string; decision_note: string | null; keys: DbKey[] };

/** A manager's own requests and keys, newest first, on their own session (067). Null until the database has the function. */
export async function readMyAccess(): Promise<MyRequest[] | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('my_ai_access');
  if (error) {
    console.error('[ai access] mine', error.code, error.message);
    return null;
  }
  return ((data as { requests?: DbRequest[] } | null)?.requests ?? []).flatMap((r) =>
    isMcpScope(r.scope) && r.scope !== 'owner_briefing'
      ? [
          {
            id: r.id,
            scope: r.scope,
            note: r.note,
            status: r.status,
            createdAt: r.created_at,
            decisionNote: r.decision_note,
            keys: r.keys.map((k) => ({ id: k.id, prefix: k.prefix, channel: isChannel(k.channel) ? k.channel : 'mcp', createdAt: k.created_at, lastUsedAt: k.last_used_at })),
          },
        ]
      : [],
  );
}

/** The access the person has now: what ChatGPT gets when they tap Allow. Postgres picks the same one again. */
export const currentAccess = (requests: MyRequest[]): MyRequest | undefined => requests.find((r) => r.status === 'approved' || r.status === 'claimed');
