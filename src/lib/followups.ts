import 'server-only';
import { ownSalesScope } from '@/lib/auth/permissions';
import { getSessionProfile } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { todayIstDate, type FollowupRow, type FollowupStatus } from '@/lib/followups-shared';
import type { Segment } from '@/lib/customer-shared';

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
  'id, customer_id, due_date, note, status, assigned_to, created_at, completed_at, customer:customers(id, full_name, business_name, mobile_number, whatsapp_number, segment), assignee:profiles!assigned_to(full_name)';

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

/**
 * Open follow-ups due today or overdue (IST), plus upcoming count.
 * Sales -> own; Managers -> own + direct team; Owner -> all; anyone else -> 0 rows (RLS). A manager may READ every follow-up
 * since 048 (the customer page), so this list is cut to their team here.
 */
export async function listTodayFollowups(): Promise<{ due: FollowupRow[]; upcomingCount: number }> {
  const [supabase, assignees] = await Promise.all([createClient(), followupAssignees()]);
  const today = todayIstDate();
  let dueQuery = supabase.from('customer_followups').select(SELECT_COLS).eq('status', 'OPEN').lte('due_date', today);
  let laterQuery = supabase.from('customer_followups').select('id', { count: 'exact', head: true }).eq('status', 'OPEN').gt('due_date', today);
  if (assignees) {
    dueQuery = dueQuery.in('assigned_to', assignees);
    laterQuery = laterQuery.in('assigned_to', assignees);
  }
  const [{ data, error }, { count }] = await Promise.all([
    dueQuery.order('due_date', { ascending: true }).order('created_at', { ascending: true }).limit(100),
    laterQuery,
  ]);
  if (error) return { due: [], upcomingCount: 0 };
  return { due: mapRows((data ?? []) as unknown as RawRow[]), upcomingCount: count ?? 0 };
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
