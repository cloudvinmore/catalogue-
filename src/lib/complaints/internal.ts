import 'server-only';
import { COMPLAINT_BUCKET, STAFF_CARD_STATUS_TEXT, type ComplaintDecision, type ComplaintStatus, type ComplaintTicket, type Recommendation } from '@/lib/complaints/shared';
import { signImagePaths } from '@/lib/products';
import { signMediaPaths } from '@/lib/storage-urls';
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

/** One photo for each product, from the price-free variant view. */
export async function complaintProductThumbs(productIds: string[]): Promise<Record<string, string>> {
  const ids = [...new Set(productIds)];
  if (!ids.length) return {};
  const { data } = await (await createClient()).from('product_variants_public').select('product_id, images, is_hero').in('product_id', ids).order('is_hero', { ascending: false });
  const paths = new Map<string, string>();
  for (const v of (data ?? []) as { product_id: string; images: string[] }[]) if (!paths.has(v.product_id) && v.images[0]) paths.set(v.product_id, v.images[0]);
  const urls = await signImagePaths([...paths.values()]);
  return Object.fromEntries([...paths].flatMap(([id, path]) => (urls[path] ? [[id, urls[path]]] : [])));
}

/**
 * Cards for these rows: their words, the voice and photo marks and a product photo, read with this person's own session from
 * the dealer-safe table. Nothing from an inspection is read here.
 */
export async function toComplaintTickets(rows: ComplaintRow[]): Promise<ComplaintTicket[]> {
  const shown = rows.slice(0, 150);
  if (!shown.length) return [];
  const { data, error } = await (await createClient())
    .from('dealer_complaints')
    .select('id, description, voice_path, photos, product_id')
    .in('id', shown.map((r) => r.id));
  if (error) console.error('[complaints] cards', error.message);
  type Extra = { id: string; description: string | null; voice_path: string | null; photos: string[]; product_id: string | null };
  const extras = new Map(((data ?? []) as Extra[]).map((e) => [e.id, e]));
  const thumbs = await complaintProductThumbs([...extras.values()].flatMap((e) => (e.product_id ? [e.product_id] : [])));
  return shown.map((r) => {
    const e = extras.get(r.id);
    return {
      id: r.id,
      href: `/complaints/${r.id}`,
      tokenNo: r.token_no,
      status: r.status,
      statusText: STAFF_CARD_STATUS_TEXT[r.status],
      createdAt: r.created_at,
      item: r.item,
      firm: r.firm,
      dealerCode: r.dealer_code,
      preview: e?.description ?? null,
      hasVoice: Boolean(e?.voice_path),
      photoCount: e?.photos.length ?? 0,
      thumbUrl: e?.product_id ? (thumbs[e.product_id] ?? null) : null,
    };
  });
}

export async function getComplaintInternal(id: string): Promise<(ComplaintDetail & { urls: Record<string, string> }) | null> {
  const { data, error } = await (await createClient()).rpc('get_complaint_internal', { p_id: id });
  if (error) console.error('[complaints] detail', error.message);
  const c = data as ComplaintDetail | null;
  if (!c) return null;
  const paths = [...(c.voice_path ? [c.voice_path] : []), ...c.photos, ...(c.pickup_photo_path ? [c.pickup_photo_path] : []), ...(c.inspection?.photos ?? [])];
  // The paths came from get_complaint_internal, which decides who may see this complaint.
  return { ...c, urls: await signMediaPaths(COMPLAINT_BUCKET, paths) };
}
