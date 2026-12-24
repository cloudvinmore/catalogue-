import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { Alert } from '@/components/ui/card';
import { requireRole } from '@/lib/auth/session';
import { AWAITING_UPDATE } from '@/lib/db-messages';
import { formatDay, istDay } from '@/lib/ist-date';
import { isMcpScope } from '@/lib/mcp/scopes';
import { createClient } from '@/lib/supabase/server';
import { AiAccessView, type AccessKey } from './ai-access-view';

export const metadata: Metadata = { title: 'AI assistant access', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

type Person = { id: string; full_name: string; is_active: boolean; role: string };

/** The keys an AI assistant uses on /api/mcp (066). Owner only: this page, its actions, the middleware and row security each check. */
export default async function AiAccessPage() {
  await requireRole(['super_admin']);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('mcp_access_tokens')
    .select('id, label, scope, token_prefix, created_by, created_at, last_used_at, revoked_at')
    .order('created_at', { ascending: false });
  if (error) console.error('[ai access]', error.code, error.message);

  const makers = [...new Set((data ?? []).map((k) => k.created_by as string))];
  const { data: people } = makers.length ? await supabase.from('profiles').select('id, full_name, is_active, role').in('id', makers) : { data: [] };
  const byId = new Map(((people ?? []) as Person[]).map((p) => [p.id, p]));

  const keys: AccessKey[] = (data ?? []).flatMap((k) => {
    if (!isMcpScope(k.scope)) return [];
    const maker = byId.get(k.created_by);
    return [
      {
        id: k.id,
        label: k.label,
        scope: k.scope,
        prefix: k.token_prefix,
        created: `${formatDay(istDay(new Date(k.created_at)))}${maker ? ` by ${maker.full_name}` : ''}`,
        lastUsedAt: k.last_used_at,
        revoked: k.revoked_at ? formatDay(istDay(new Date(k.revoked_at))) : null,
        // The same rule as the database: a key stops with the owner account that made it.
        stopped: !maker || !maker.is_active || maker.role !== 'super_admin',
      },
    ];
  });

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 pb-28 lg:pb-10">
      <div>
        <PageBackLink href="/admin" label="Admin" />
        <h1 className="page-title">AI assistant access</h1>
        <p className="mt-1.5 max-w-prose text-sm text-pretty text-muted">Connect Claude or Antigravity to check supplier PDFs and stock status. Read-only access only.</p>
      </div>
      {error ? <Alert tone="error">{AWAITING_UPDATE}</Alert> : <AiAccessView keys={keys} />}
    </div>
  );
}
