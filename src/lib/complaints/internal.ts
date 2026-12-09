import 'server-only';
import { COMPLAINT_BUCKET, type ComplaintDecision, type ComplaintStatus, type Recommendation } from '@/lib/complaints/shared';
import { signPrivatePaths } from '@/lib/products';
import { createClient } from '@/lib/supabase/server';

export type ComplaintRow = {
  id: string;
  token_no: string;
  status: ComplaintStatus;
  decision: ComplaintDecision | null;
  created_at: string;
  firm: string;
  dealer_code: string | null;
  item: string | null;
};

export type ComplaintDetail = {
  id: string;
  token_no: string;
  status: ComplaintStatus;
  decision: ComplaintDecision | null;
  created_at: string;
  description: string | null;
  voice_path: string | null;
  photos: string[];
  product_id: string | null;
  product_name: string | null;
  product_sku: string | null;
  product_text: string | null;
  dealer_message: string | null;
  picked_up_at: string | null;
  collector_name: string | null;
  pickup_photo_path: string | null;
  firm: string;
  dealer_code: string | null;
  firm_mobile: string | null;
  raised_by_name: string | null;
  inspection: { recommendation: Recommendation; notes: string | null; photos: string[]; created_at: string; inspector_name: string | null } | null;
};

/** The complaints this person may work: their own dealers' (salesperson) or all (approvers). The database decides. */
export async function listComplaintsInternal(scope: 'open' | 'closed' = 'open'): Promise<ComplaintRow[]> {
  const { data, error } = await (await createClient()).rpc('list_complaints_internal', { p_scope: scope });
  if (error) console.error('[complaints] list', error.message);
  return (data ?? []) as ComplaintRow[];
}

export async function getComplaintInternal(id: string): Promise<(ComplaintDetail & { urls: Record<string, string> }) | null> {
  const { data, error } = await (await createClient()).rpc('get_complaint_internal', { p_id: id });
  if (error) console.error('[complaints] detail', error.message);
  const c = data as ComplaintDetail | null;
  if (!c) return null;
  const paths = [...(c.voice_path ? [c.voice_path] : []), ...c.photos, ...(c.pickup_photo_path ? [c.pickup_photo_path] : []), ...(c.inspection?.photos ?? [])];
  return { ...c, urls: await signPrivatePaths(COMPLAINT_BUCKET, paths, 60 * 60) };
}
