import 'server-only';
import { assertPriceFree } from '@/lib/price-guard';
import { createClient } from '@/lib/supabase/server';
import type { Returns } from '@/lib/ops/triage';

/** Returns waiting for triage and the latest confirmed ones (047), or those of one complaint. Receiving, warehouse and approvers. */
export async function listReturns(complaintId?: string): Promise<Returns> {
  const { data, error } = await (await createClient()).rpc('ops_list_returns', { p_complaint: complaintId ?? null });
  if (error) throw new Error(`The returns could not be loaded: ${error.message}`);
  const r = data as Omit<Returns, 'incoming'> & Partial<Returns>;
  return assertPriceFree({ ...r, incoming: r.incoming ?? [] }, 'ops returns');
}
