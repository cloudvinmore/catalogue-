import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { Alert } from '@/components/ui/card';
import { TabLinks } from '@/components/ui/tab-links';
import { effectivePermissions } from '@/lib/auth/permissions';
import { requireRole } from '@/lib/auth/session';
import { AWAITING_UPDATE } from '@/lib/db-messages';
import { formatDay, formatMoment, istDay } from '@/lib/ist-date';
import { requestableScopes } from '@/lib/mcp/access';
import { isChannel, OUTCOMES, TOOL_WORDS, toolWords, type Outcome } from '@/lib/mcp/activity';
import { isMcpScope, REQUEST_SCOPES, type RequestScope } from '@/lib/mcp/scopes';
import { createClient } from '@/lib/supabase/server';
import { ROLE_LABEL, type UserRole } from '@/lib/types';
import { ActivityTab, type ActivityRow } from './activity-tab';
import { KeysTab, type AccessKey, type Candidate } from './keys-tab';
import { RequestsTab, type AccessRequest } from './requests-tab';

export const metadata: Metadata = { title: 'AI assistant access', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

type Supabase = Awaited<ReturnType<typeof createClient>>;
type Person = { id: string; full_name: string; role: UserRole; designation: string | null; department: string | null; is_active: boolean; approval_status: string; must_change_password: boolean; permissions: unknown };

const TABS = ['keys', 'requests', 'activity'] as const;
const PAGE = 50;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Everyone who can hold a key: owners, managers and Operations. Flags come only through staff_profiles() (034). */
async function readPeople(supabase: Supabase): Promise<Map<string, Person>> {
  const { data, error } = await supabase
    .rpc('staff_profiles')
    .select('id, full_name, role, designation, department, is_active, approval_status, must_change_password, permissions')
    .in('role', ['super_admin', 'manager', 'ops_staff'])
    .order('full_name');
  if (error) console.error('[ai access] people', error.code, error.message);
  return new Map(((data ?? []) as Person[]).map((p) => [p.id, p]));
}

const roleOf = (p: Person | undefined): string => (p ? [p.designation || ROLE_LABEL[p.role], p.department].filter(Boolean).filter((v, i, all) => all.indexOf(v) === i).join(' · ') : 'No longer on the staff list');
const nameOf = (p: Person | undefined): string => p?.full_name ?? 'Former colleague';
/** The same rule as the database, for a hint only: Postgres decides on every call. */
const scopesOf = (p: Person | undefined): RequestScope[] =>
  p && p.is_active && p.approval_status === 'APPROVED' && !p.must_change_password ? requestableScopes({ role: p.role, permissions: effectivePermissions(p.role, p.department, p.permissions) }) : [];
const day = (iso: string) => formatDay(istDay(new Date(iso)));

async function readKeys(supabase: Supabase, people: Map<string, Person>): Promise<AccessKey[] | null> {
  const { data, error } = await supabase
    .from('mcp_access_tokens')
    .select('id, label, scope, token_prefix, created_by, assigned_to, client_channel, created_at, last_used_at, revoked_at')
    .order('created_at', { ascending: false })
    .limit(300);
  if (error) {
    console.error('[ai access] keys', error.code, error.message);
    return null;
  }
  return data.flatMap((k) => {
    if (!isMcpScope(k.scope)) return [];
    const maker = people.get(k.created_by);
    const holder = k.assigned_to ? people.get(k.assigned_to) : undefined;
    const makerGone = !maker || !maker.is_active || maker.role !== 'super_admin';
    const holderGone = k.assigned_to !== null && !scopesOf(holder).some((s) => s === k.scope);
    return [
      {
        id: k.id,
        name: k.assigned_to ? nameOf(holder) : k.label,
        role: k.assigned_to ? roleOf(holder) : `Owner's key${maker ? `, ${maker.full_name}` : ''}`,
        manager: k.assigned_to !== null,
        scope: k.scope,
        channel: isChannel(k.client_channel) ? k.client_channel : 'mcp',
        prefix: k.token_prefix,
        created: day(k.created_at),
        lastUsedAt: k.last_used_at,
        revoked: k.revoked_at ? day(k.revoked_at) : null,
        stopped: k.revoked_at ? null : makerGone ? 'Not working: the owner who allowed it is no longer active.' : holderGone ? 'Not working: this person’s role or switches no longer allow it.' : null,
      },
    ];
  });
}

async function readRequests(supabase: Supabase, people: Map<string, Person>): Promise<AccessRequest[] | null> {
  const { data, error } = await supabase
    .from('ai_access_requests')
    .select('id, requester_id, requested_scope, note, status, decided_at, decision_note, created_at')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) {
    console.error('[ai access] requests', error.code, error.message);
    return null;
  }
  return data.flatMap((r) => {
    if (!isMcpScope(r.requested_scope)) return [];
    const p = people.get(r.requester_id);
    return [
      {
        id: r.id,
        name: nameOf(p),
        role: roleOf(p),
        scope: r.requested_scope,
        note: r.note,
        status: r.status as AccessRequest['status'],
        sent: formatMoment(r.created_at),
        decided: r.decided_at ? formatMoment(r.decided_at) : null,
        decisionNote: r.decision_note,
        allowed: scopesOf(p).some((s) => s === r.requested_scope),
      },
    ];
  });
}

async function readActivity(supabase: Supabase, people: Map<string, Person>, by: { person: string | null; tool: string | null; page: number }) {
  let query = supabase.from('ai_activity_logs').select('id, actor_id, client_channel, tool_name, query_summary, result_count, outcome, created_at').order('id', { ascending: false });
  if (by.person) query = query.eq('actor_id', by.person);
  if (by.tool) query = query.eq('tool_name', by.tool);
  // One more than a page, so that "Older" shows only when there is something older.
  const [{ data, error }, { data: holders }] = await Promise.all([
    query.range((by.page - 1) * PAGE, by.page * PAGE),
    supabase.from('mcp_access_tokens').select('assigned_to, created_by').limit(500),
  ]);
  if (error) {
    console.error('[ai access] activity', error.code, error.message);
    return null;
  }
  const rows: ActivityRow[] = data.slice(0, PAGE).map((r) => ({
    id: r.id,
    name: nameOf(people.get(r.actor_id ?? '')),
    channel: isChannel(r.client_channel) ? r.client_channel : 'mcp',
    action: toolWords(r.tool_name),
    summary: r.query_summary,
    count: r.result_count,
    outcome: OUTCOMES.includes(r.outcome as Outcome) ? (r.outcome as Outcome) : 'error',
    at: formatMoment(r.created_at),
  }));
  const ids = [...new Set((holders ?? []).map((k) => (k.assigned_to ?? k.created_by) as string))];
  return { rows, older: data.length > PAGE, holders: ids.map((id) => ({ value: id, label: nameOf(people.get(id)) })).sort((a, b) => a.label.localeCompare(b.label)) };
}

/**
 * AI assistant access (066, 067): keys, what managers ask for, and what every key was used for. Owner only: this page, its actions,
 * the middleware and row security each check. A manager has /account/ai-access and never sees any of this.
 */
export default async function AiAccessPage({ searchParams }: { searchParams: Promise<{ tab?: string; person?: string; tool?: string; page?: string }> }) {
  await requireRole(['super_admin']);
  const params = await searchParams;
  const tab = TABS.find((t) => t === params.tab) ?? 'keys';
  const filter = {
    person: params.person && UUID.test(params.person) ? params.person : null,
    tool: params.tool && Object.hasOwn(TOOL_WORDS, params.tool) ? params.tool : null,
    page: Math.min(200, Math.max(1, Number.parseInt(params.page ?? '1', 10) || 1)),
  };
  const supabase = await createClient();
  const [people, waiting] = await Promise.all([
    readPeople(supabase),
    supabase.from('ai_access_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
  ]);
  const [keys, requests, activity] = await Promise.all([
    tab === 'keys' ? readKeys(supabase, people) : null,
    tab === 'requests' ? readRequests(supabase, people) : null,
    tab === 'activity' ? readActivity(supabase, people, filter) : null,
  ]);
  const candidates: Candidate[] = [...people.values()].flatMap((p) => {
    const scopes = scopesOf(p);
    return scopes.length ? [{ id: p.id, name: p.full_name, role: roleOf(p), scopes: REQUEST_SCOPES.filter((s) => scopes.includes(s)) }] : [];
  });

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 pb-28 lg:pb-10">
      <div>
        <PageBackLink href="/admin" label="Admin" />
        <h1 className="page-title">AI assistant access</h1>
        <p className="mt-1.5 max-w-prose text-sm text-pretty text-muted">Let Claude or ChatGPT check supplier PDFs, stock status and business figures. Read-only, without prices or customers.</p>
      </div>
      <TabLinks
        label="AI assistant access"
        current={tab}
        items={[
          { key: 'keys', label: 'Keys', href: '/admin/ai-access' },
          { key: 'requests', label: 'Requests', href: '/admin/ai-access?tab=requests', due: waiting.count ?? 0 },
          { key: 'activity', label: 'Activity', href: '/admin/ai-access?tab=activity' },
        ]}
      />
      {tab === 'keys' && keys ? (
        <KeysTab keys={keys} candidates={candidates} />
      ) : tab === 'requests' && requests ? (
        <RequestsTab requests={requests} />
      ) : tab === 'activity' && activity ? (
        <ActivityTab rows={activity.rows} older={activity.older} people={activity.holders} filter={filter} />
      ) : (
        <Alert tone="error">{AWAITING_UPDATE}</Alert>
      )}
    </div>
  );
}
