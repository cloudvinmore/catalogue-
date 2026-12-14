import 'server-only';
import { cache } from 'react';
import type { ComplaintDecision, ComplaintStatus } from '@/lib/complaints/shared';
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

/** The numbers behind the Pending tab and the Complaints badges. Read once per request. */
export const getComplaintCounts = cache(async (): Promise<{ to_inspect: number; to_decide: number; to_close: number }> => {
  const { data, error } = await (await createClient()).rpc('get_complaint_counts');
  if (error) console.error('[complaints] counts', error.message);
  return { to_inspect: 0, to_decide: 0, to_close: 0, ...((data ?? {}) as object) };
});
