import 'server-only';
import { cache } from 'react';
import type { ComplaintDecision, ComplaintStatus, Priority } from '@/lib/complaints/shared';
import { createClient } from '@/lib/supabase/server';

/** One complaint on the salesperson / approver board (040). The dealer's contact is the firm's own registration. */
export type QueueRow = {
  id: string;
  token_no: string;
  status: ComplaintStatus;
  decision: ComplaintDecision | null;
  created_at: string;
  firm: string;
  dealer_code: string | null;
  contact_name: string | null;
  contact_mobile: string | null;
  item: string | null;
  product_id: string | null;
  preview: string | null;
  has_voice: boolean;
  photo_count: number;
  /** This person is the firm's salesperson. */
  mine: boolean;
  /** No salesperson can take it, so it waits for an approver. */
  unassigned: boolean;
};

/**
 * The complaints this person may work: their own dealers' (salesperson) or all (approvers); the database decides, and refuses
 * anyone without "manage customers". 'action' = still waiting on someone. Null when the read failed.
 */
export const listComplaintQueue = cache(async (scope: 'action' | 'all', id?: string): Promise<QueueRow[] | null> => {
  const { data, error } = await (await createClient()).rpc('list_complaint_queue', { p_scope: scope, p_id: id ?? null });
  if (error) {
    console.error('[complaints] queue', error.message);
    return null;
  }
  return (data ?? []) as QueueRow[];
});

export type ComplaintFlagsRow = { priority: Priority };

/**
 * Priority for staff list cards, by complaint id: the office's answer where there is one, else the
 * assessment's. Internal. Read with the caller's own session, so row security decides (both tables have internal-only select
 * policies), and only these columns are selected: no notes, recommendation or cost. Never call it from a dealer route.
 */
export async function complaintFlags(ids: string[]): Promise<Map<string, ComplaintFlagsRow>> {
  const flags = new Map<string, ComplaintFlagsRow>();
  if (!ids.length) return flags;
  const supabase = await createClient();
  const read = (table: 'complaint_inspections' | 'complaint_decisions') => supabase.from(table).select('complaint_id, priority').in('complaint_id', ids);
  const [inspections, decisions] = await Promise.all([read('complaint_inspections'), read('complaint_decisions')]);
  for (const res of [inspections, decisions]) {
    // The pills are extra: a failed read leaves the cards without them.
    if (res.error) console.error('[complaints] flags', res.error.message);
    for (const r of (res.data ?? []) as { complaint_id: string; priority: Priority | null }[]) {
      flags.set(r.complaint_id, { priority: r.priority ?? 'NORMAL' });
    }
  }
  return flags;
}

/** Tickets not closed or refused yet, for this person's own scope (row security): the one meaning of "open complaints" on every screen. */
export const countOpenComplaints = cache(async (): Promise<number | null> => {
  const { count, error } = await (await createClient()).from('dealer_complaints').select('id', { count: 'exact', head: true }).not('status', 'in', '(CLOSED,REJECTED)');
  if (error) console.error('[complaints] open', error.message);
  return error ? null : (count ?? 0);
});

/**
 * The numbers behind the Pending tab and the Complaints badges. Read once per request. `to_answer` = what waits for THIS person, the rule
 * of the Pending list (065); before 065 it falls back to everything waiting to be checked or decided.
 */
export const getComplaintCounts = cache(async (): Promise<{ to_inspect: number; to_decide: number; to_close: number; to_answer: number }> => {
  const { data, error } = await (await createClient()).rpc('get_complaint_counts');
  if (error) console.error('[complaints] counts', error.message);
  const c = { to_inspect: 0, to_decide: 0, to_close: 0, ...((data ?? {}) as { to_answer?: number }) };
  return { ...c, to_answer: c.to_answer ?? c.to_inspect + c.to_decide };
});
