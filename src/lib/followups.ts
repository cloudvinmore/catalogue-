import 'server-only';
import { ownSalesScope } from '@/lib/auth/permissions';
import { getSessionProfile } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { readFollowupNote, todayIstDate, type FollowupRow, type FollowupStatus, type RecentContact } from '@/lib/followups-shared';
import { CHANNEL_LABEL, type Segment, type VisitChannel } from '@/lib/customer-shared';
import { townOf } from '@/lib/town';

type RawRow = {
  id: string;
  customer_id: string;
  due_date: string;
  note: string | null;
  status: FollowupStatus;
  assigned_to: string;
  created_at: string;
  completed_at: string | null;
  customer: {
    id: string;
    full_name: string;
    business_name: string | null;
    mobile_number: string;
    whatsapp_number: string | null;
    segment: Segment;
    billing_address: string | null;
  } | null;
  assignee: { full_name: string } | null;
};

function mapRows(rows: RawRow[]): FollowupRow[] {
  return rows
    .filter((r) => Boolean(r.customer))
    .map((r) => ({
      id: r.id,
      customerId: r.customer_id,
      customerName: r.customer!.full_name,
      businessName: r.customer!.business_name ?? null,
      mobileNumber: r.customer!.mobile_number,
      whatsappNumber: r.customer!.whatsapp_number ?? null,
      segment: r.customer!.segment,
      town: townOf(r.customer!.billing_address), // the address itself never leaves the server here
      dueDate: r.due_date,
      note: r.note ?? null,
      status: r.status,
      assignedToId: r.assigned_to,
      assignedToName: r.assignee?.full_name ?? null,
      createdAt: r.created_at,
      completedAt: r.completed_at ?? null,
    }));
}

const SELECT_COLS =
  'id, customer_id, due_date, note, status, assigned_to, created_at, completed_at, customer:customers(id, full_name, business_name, mobile_number, whatsapp_number, segment, billing_address), assignee:profiles!assigned_to(full_name)';

/** Whose follow-ups "today's list" means: null = everyone (owner), else own, plus the direct team for a manager. */
async function followupAssignees(): Promise<string[] | null> {
  const [supabase, profile] = await Promise.all([createClient(), getSessionProfile()]);
  if (!profile || profile.role === 'super_admin') return null;
  if (profile.role !== 'manager') return [profile.id];
  const { data: team } = await supabase.from('profiles').select('id').eq('manager_id', profile.id);
  return [profile.id, ...(team ?? []).map((t) => t.id as string)];
}

/** How many open follow-ups are due today or overdue (Home and the Customers pill); null when the count could not be read. */
export async function countDueFollowups(): Promise<number | null> {
  const [supabase, assignees] = await Promise.all([createClient(), followupAssignees()]);
  let query = supabase.from('customer_followups').select('id', { count: 'exact', head: true }).eq('status', 'OPEN').lte('due_date', todayIstDate());
  if (assignees) query = query.in('assigned_to', assignees);
  const { count, error } = await query;
  return error ? null : (count ?? 0);
}

export type FollowupBoard = {
  /** Open, soonest first: overdue, today, then ahead. */
  items: FollowupRow[];
  counts: { overdue: number; today: number; upcoming: number };
  recent: RecentContact[];
};

/**
 * The Follow-ups tab: every open follow-up with its counts, and who was contacted lately.
 * Sales -> own; Managers -> own + direct team; Owner -> all; anyone else -> 0 rows (RLS). A manager may READ every follow-up
 * since 048 (the customer page), so this list is cut to their team here.
 */
export async function loadFollowupBoard(): Promise<FollowupBoard> {
  const [supabase, assignees] = await Promise.all([createClient(), followupAssignees()]);
  const today = todayIstDate();
  let open = supabase.from('customer_followups').select(SELECT_COLS).eq('status', 'OPEN');
  if (assignees) open = open.in('assigned_to', assignees);
  const count = (op: 'lt' | 'eq' | 'gt') => {
    let q = supabase.from('customer_followups').select('id', { count: 'exact', head: true }).eq('status', 'OPEN');
    if (assignees) q = q.in('assigned_to', assignees);
    return q.filter('due_date', op, today);
  };
  const [{ data, error }, overdue, due, later, recent] = await Promise.all([
    open.order('due_date', { ascending: true }).order('created_at', { ascending: true }).limit(100),
    count('lt'),
    count('eq'),
    count('gt'),
    listRecentContacts(supabase, assignees),
  ]);
  if (error) console.error('[followups] board', error.message);
  return {
    items: mapRows((data ?? []) as unknown as RawRow[]),
    counts: { overdue: overdue.count ?? 0, today: due.count ?? 0, upcoming: later.count ?? 0 },
    recent,
  };
}

const RECENT_LIMIT = 20;
const CUSTOMER_COLS = 'customer:customers(id, full_name, business_name, mobile_number, whatsapp_number, segment, billing_address)';

/** The latest completed follow-up or visit of each customer, newest first, in the same scope as the follow-ups above. */
async function listRecentContacts(supabase: Awaited<ReturnType<typeof createClient>>, assignees: string[] | null): Promise<RecentContact[]> {
  let done = supabase
    .from('customer_followups')
    .select(`id, note, completed_at, ${CUSTOMER_COLS}, person:profiles!assigned_to(full_name)`)
    .eq('status', 'DONE')
    .not('completed_at', 'is', null);
  let visits = supabase.from('customer_visits').select(`id, visited_at, channel, visit_notes, ${CUSTOMER_COLS}, person:profiles!handled_by(full_name)`);
  if (assignees) {
    done = done.in('assigned_to', assignees);
    visits = visits.in('handled_by', assignees);
  }
  const [d, v] = await Promise.all([
    done.order('completed_at', { ascending: false }).limit(RECENT_LIMIT),
    visits.order('visited_at', { ascending: false }).limit(RECENT_LIMIT * 2),
  ]);
  if (d.error) console.error('[followups] recent follow-ups', d.error.message);
  if (v.error) console.error('[followups] recent visits', v.error.message);
  type Base = { id: string; customer: RawRow['customer']; person: { full_name: string } | null };
  const entry = (r: Base, kind: string, at: string, what: string, note: string | null): RecentContact[] =>
    r.customer
      ? [
          {
            key: `${kind}-${r.id}`,
            customerId: r.customer.id,
            customerName: r.customer.full_name,
            businessName: r.customer.business_name ?? null,
            mobileNumber: r.customer.mobile_number,
            whatsappNumber: r.customer.whatsapp_number ?? null,
            segment: r.customer.segment,
            town: townOf(r.customer.billing_address),
            at,
            what,
            note,
            byName: r.person?.full_name ?? null,
          },
        ]
      : [];
  const all = [
    ...((d.data ?? []) as unknown as (Base & { note: string | null; completed_at: string })[]).flatMap((r) => {
      const plan = readFollowupNote(r.note);
      const what = plan.method === 'Call' ? 'Follow-up call completed' : plan.method === 'WhatsApp' ? 'WhatsApp follow-up completed' : 'Follow-up completed';
      return entry(r, 'followup', r.completed_at, what, plan.note || null);
    }),
    ...((v.data ?? []) as unknown as (Base & { visited_at: string; channel: VisitChannel; visit_notes: string | null })[]).flatMap((r) =>
      entry(r, 'visit', r.visited_at, r.channel === 'SHOWROOM' ? 'Showroom visit' : r.channel === 'EXPO' ? 'Expo visit' : CHANNEL_LABEL[r.channel], r.visit_notes?.trim() || null),
    ),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const seen = new Set<string>();
  return all.filter((c) => !seen.has(c.customerId) && seen.add(c.customerId)).slice(0, RECENT_LIMIT);
}

/** How many follow-ups are open in this person's scope, whatever their date (the Follow-ups tab). */
export async function countOpenFollowups(): Promise<number | null> {
  const [supabase, assignees] = await Promise.all([createClient(), followupAssignees()]);
  let query = supabase.from('customer_followups').select('id', { count: 'exact', head: true }).eq('status', 'OPEN');
  if (assignees) query = query.in('assigned_to', assignees);
  const { count, error } = await query;
  return error ? null : (count ?? 0);
}

/** All visible follow-ups for one customer (open items first, then completed/dismissed). */
export async function listCustomerFollowups(customerId: string): Promise<FollowupRow[]> {
  const [supabase, profile] = await Promise.all([createClient(), getSessionProfile()]);
  const scope = ownSalesScope(profile);
  let query = supabase.from('customer_followups').select(SELECT_COLS).eq('customer_id', customerId);
  if (scope) query = query.eq('assigned_to', scope);
  const { data, error } = await query
    .order('due_date', { ascending: true })
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) return [];
  const rows = mapRows((data ?? []) as unknown as RawRow[]);
  return rows.sort((a, b) => Number(b.status === 'OPEN') - Number(a.status === 'OPEN'));
}

/** Each listed customer's earliest open follow-up date, in one read. Scoped as the customer page's list is. */
export async function nextFollowupDates(customerIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!customerIds.length) return out;
  const [supabase, profile] = await Promise.all([createClient(), getSessionProfile()]);
  const scope = ownSalesScope(profile);
  let query = supabase.from('customer_followups').select('customer_id, due_date').eq('status', 'OPEN').in('customer_id', customerIds);
  if (scope) query = query.eq('assigned_to', scope);
  const { data, error } = await query.order('due_date', { ascending: true }).limit(1000);
  if (error) console.error('[followups] next dates', error.message); // the rows just show no date
  for (const r of (data ?? []) as { customer_id: string; due_date: string }[]) if (!out.has(r.customer_id)) out.set(r.customer_id, r.due_date);
  return out;
}
