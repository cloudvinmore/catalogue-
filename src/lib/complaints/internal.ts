import 'server-only';
import { complaintFlags, type QueueRow } from '@/lib/complaints/queue';
import { nowWith, COMPLAINT_BUCKET, DEALER_STATUS_TEXT, type ComplaintDecision, type ComplaintStatus, type ChargeMode, type ComplaintTicket, type Priority, type Recommendation, type ServiceMode, type TaskLine } from '@/lib/complaints/shared';
import { signThumbPaths } from '@/lib/products';
import { signMediaPaths } from '@/lib/storage-urls';
import { createClient } from '@/lib/supabase/server';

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
  /** The colleague who registered it for the dealer; null when the dealer did it themselves. */
  registered_by_name: string | null;
  service_mode: ServiceMode | null;
  charge_mode: ChargeMode | null;
  driver_name: string | null;
  vehicle_no: string | null;
  assigned_at: string | null;
  /** Nothing is left to do before an approver may close it (decided in Postgres). */
  closable: boolean;
  received_at: string | null;
  credit_note_ref: string | null;
  inspection: {
    recommendation: Recommendation;
    notes: string | null;
    photos: string[];
    created_at: string;
    inspector_name: string | null;
    priority: Priority;
    estimated_cost: number | null;
  } | null;
  office: {
    priority: Priority;
    approved_cost: number | null;
    credit_required: boolean;
    office_note: string | null;
    decided_at: string;
    decided_by_name: string | null;
  } | null;
  tasks: { duty: string; kind: string; role: 'OWNER' | 'VIEW'; status: 'OPEN' | 'DONE' | 'CANCELLED' }[];
};

/** One photo for each product, from the price-free variant view. */
export async function complaintProductThumbs(productIds: string[]): Promise<Record<string, string>> {
  const ids = [...new Set(productIds)];
  if (!ids.length) return {};
  const { data } = await (await createClient()).from('product_variants_public').select('product_id, images, is_hero').in('product_id', ids).order('is_hero', { ascending: false });
  const paths = new Map<string, string>();
  for (const v of (data ?? []) as { product_id: string; images: string[] }[]) if (!paths.has(v.product_id) && v.images[0]) paths.set(v.product_id, v.images[0]);
  const urls = await signThumbPaths([...paths.values()]);
  return Object.fromEntries([...paths].flatMap(([id, path]) => (urls[path] ? [[id, urls[path]]] : [])));
}

/** The Operations jobs still open on these tickets. Row security shows them to approvers; a salesperson reads just "Operations". */
async function openTasksOf(ids: string[]): Promise<Map<string, TaskLine[]>> {
  const out = new Map<string, TaskLine[]>();
  if (!ids.length) return out;
  const { data, error } = await (await createClient()).from('complaint_tasks').select('complaint_id, duty, kind, role, status').in('complaint_id', ids).eq('role', 'OWNER').eq('status', 'OPEN');
  if (error) console.error('[complaints] tasks', error.message);
  for (const { complaint_id, ...t } of (data ?? []) as (TaskLine & { complaint_id: string })[]) out.set(complaint_id, [...(out.get(complaint_id) ?? []), t]);
  return out;
}

/** What this person is asked for: a decision (approvers), or a check of a ticket that is theirs or that nobody else can take. */
export function complaintTodo(r: Pick<QueueRow, 'status' | 'mine' | 'unassigned'>, approver: boolean): 'check' | 'decide' | null {
  if (r.status === 'INSPECTED') return approver ? 'decide' : null;
  return (r.status === 'REGISTERED' || r.status === 'AWAITING_INSPECTION') && (r.mine || (approver && r.unassigned)) ? 'check' : null;
}

/** Staff list cards from queue rows: the words and marks come with the row, plus one product photo. Decisions lead an approver's list. */
export async function queueTickets(rows: QueueRow[], staffName: string, approver: boolean): Promise<ComplaintTicket[]> {
  const first = (r: QueueRow) => Number(complaintTodo(r, approver) === 'decide');
  const shown = [...rows].sort((a, b) => first(b) - first(a)).slice(0, 150);
  const [thumbs, flags, tasks] = await Promise.all([
    complaintProductThumbs(shown.flatMap((r) => (r.product_id ? [r.product_id] : []))),
    // Only an assessed complaint can have a priority.
    complaintFlags(shown.filter((r) => r.status !== 'REGISTERED' && r.status !== 'AWAITING_INSPECTION').map((r) => r.id)),
    openTasksOf(shown.filter((r) => r.status === 'APPROVED' || r.status === 'PICKED_UP').map((r) => r.id)),
  ]);
  return shown.map((r) => ({
    id: r.id,
    href: `/complaints/${r.id}`,
    tokenNo: r.token_no,
    status: r.status,
    statusText: DEALER_STATUS_TEXT[r.status],
    createdAt: r.created_at,
    item: r.item,
    firm: r.firm,
    dealerCode: r.dealer_code,
    preview: r.preview,
    hasVoice: r.has_voice,
    photoCount: r.photo_count,
    thumbUrl: r.product_id ? (thumbs[r.product_id] ?? null) : null,
    todo: complaintTodo(r, approver),
    waitingOn: complaintTodo(r, approver) === 'check' && r.mine ? 'you' : r.unassigned && r.status === 'REGISTERED' ? 'a manager to assign' : (nowWith({ status: r.status, tasks: tasks.get(r.id) ?? [] }) ?? (r.status === 'APPROVED' || r.status === 'PICKED_UP' ? 'Operations' : null)),
    contact: { name: r.contact_name, mobile: r.contact_mobile, staffName, ...flags.get(r.id) },
  }));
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
