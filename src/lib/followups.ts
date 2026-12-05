import 'server-only';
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

/**
 * Open follow-ups due today or overdue (IST), plus upcoming count.
 * Scoped automatically by RLS: Sales -> own; Managers -> own + direct team; Owner -> all; Warehouse/Graphics -> 0 rows.
 */
export async function listTodayFollowups(): Promise<{ due: FollowupRow[]; upcomingCount: number }> {
  const supabase = await createClient();
  const today = todayIstDate();
  const [{ data, error }, { count }] = await Promise.all([
    supabase
      .from('customer_followups')
      .select(SELECT_COLS)
      .eq('status', 'OPEN')
      .lte('due_date', today)
      .order('due_date', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(25),
    supabase
      .from('customer_followups')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'OPEN')
      .gt('due_date', today),
  ]);
  if (error) return { due: [], upcomingCount: 0 };
  return { due: mapRows((data ?? []) as unknown as RawRow[]), upcomingCount: count ?? 0 };
}

/** All visible follow-ups for one customer (open items first, then completed/dismissed). */
export async function listCustomerFollowups(customerId: string): Promise<FollowupRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('customer_followups')
    .select(SELECT_COLS)
    .eq('customer_id', customerId)
    .order('due_date', { ascending: true })
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) return [];
  const rows = mapRows((data ?? []) as unknown as RawRow[]);
  return rows.sort((a, b) => Number(b.status === 'OPEN') - Number(a.status === 'OPEN'));
}
