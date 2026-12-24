import 'server-only';
import { cache } from 'react';
import { MEDIA_ACCESS, canAccess, canApproveDealers, isGraphics, pendingTabs } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { sharedOutsideRender } from '@/lib/global-cache';
import { getComplaintCounts } from '@/lib/complaints/queue';
import { needsLogo } from '@/lib/dealer/branding';
import { waitingOnIndfurn } from '@/lib/dealer/requests';
import type { DealerBrandingFirm, DealerOverview } from '@/lib/dealer/shared';
import { NO_PENDING, type PendingCounts } from '@/lib/pending-shared';
import { readMissingDetails, type MediaListItem } from '@/lib/products';
import { noteRpcFallback } from '@/lib/rpc-fallback';
import type { SessionProfile } from '@/lib/types';

type Queued = Pick<MediaListItem, 'publish_status' | 'submitted_by'>;

/** With Graphics: waiting for a photo, or sent back to be fixed. */
export const awaitsGraphics = (p: Queued) => p.publish_status === 'PENDING_MEDIA' || p.publish_status === 'CHANGES_REQUESTED';

/** The shared photo queue: a sent-back product is its submitter's own job (My submissions), not everyone's. */
export const awaitsPhotos = (p: Queued) => p.publish_status === 'PENDING_MEDIA' || (p.publish_status === 'CHANGES_REQUESTED' && !p.submitted_by);

/** Still on its way for whoever sent it. */
export const isOwnOpen = (p: Queued) => p.publish_status !== 'PUBLISHED' && p.publish_status !== 'REJECTED';

type Client = Awaited<ReturnType<typeof createClient>>;

/*
 * Three numbers have no count function in the database and cost a long read: products missing details, dealer requests, dealer
 * logos. Executed outside the page render store (`sharedOutsideRender`), so unrelated `revalidatePath('/', 'layout')` calls do
 * not flush them and trigger repeated scans. Each number is shared only across users allowed to see it; failures throw so they
 * are never cached.
 */
export function sharedNumber<T>(name: string, seconds: number, read: () => Promise<T>): Promise<T> {
  return sharedOutsideRender(['pending', name], seconds, read);
}

const detailsCount = (supabase: Client) =>
  sharedNumber('details', 300, async () => {
    const { data, error } = await supabase.rpc('count_products_missing_details');
    if (!error && typeof data === 'number') return data;
    if (!error && typeof data === 'string' && /^\d+$/.test(data)) return Number(data);
    noteRpcFallback('count_products_missing_details', error);
    return (await readMissingDetails(supabase)).size;
  });

/** Short: a dealer registers on their own phone, which refreshes nothing on the staff side. */
export const dealerCounts = (supabase: Client) =>
  sharedNumber('dealers-2', 60, async () => {
    const { data, error } = await supabase.rpc('admin_list_dealers');
    if (error) throw new Error(error.message);
    const { dealers } = data as DealerOverview;
    const { approvals, seats, staff } = waitingOnIndfurn(dealers);
    return { active: dealers.filter((d) => d.status === 'ACTIVE').length, approvals: approvals.length, seats: seats.length, staff: staff.length };
  });

export const logoCount = (supabase: Client) =>
  sharedNumber('dealer-logos', 300, async () => {
    const { data, error } = await supabase.rpc('marketing_list_dealer_firms');
    if (error) throw new Error(error.message);
    return (data as DealerBrandingFirm[]).filter(needsLogo).length;
  });

/** Unpublished products, two columns each: who it waits on. Much smaller than the queue /pending lists. */
async function openProducts(supabase: Client): Promise<Queued[]> {
  const { data, error } = await supabase.rpc('list_products_for_media', { p_pending_only: true }).select('publish_status, submitted_by');
  if (error) throw new Error(error.message);
  return (data ?? []) as Queued[];
}

/**
 * What is waiting for this person. The database scopes the action numbers to the caller; the lists a person only follows (or
 * works as a catalogue editor) are counted from the same price-free function /pending shows, so a tab and its badge agree.
 * A badge must never take a page down, so a failed read counts as nothing waiting.
 * Cached per render: the shell's badge, Home's banner and /pending's tabs ask once between them.
 */
export const getPendingCounts = cache(async (profile: SessionProfile): Promise<PendingCounts> => {
  const tabs = pendingTabs(profile);
  if (!tabs.length) return NO_PENDING;
  const has = (t: (typeof tabs)[number]) => tabs.includes(t);
  const canReadProductMedia = profile.role === 'super_admin' || canAccess(profile, MEDIA_ACCESS);
  const supabase = await createClient();
  const [base, products, requests, missing, complaintRes, dealers, logos, updates] = await Promise.all([
    supabase.rpc('get_pending_verification_counts'),
    canReadProductMedia && (has('waiting') || has('mine')) ? openProducts(supabase).catch(() => []) : ([] as Queued[]),
    has('mine') ? supabase.from('staff_requests').select('id', { count: 'exact', head: true }).eq('submitted_by', profile.id).eq('status', 'PENDING') : null,
    has('details') ? detailsCount(supabase).catch(() => 0) : 0,
    has('complaints') ? getComplaintCounts() : null, // shared with the shell's Complaints badge
    // Approvers only: this number is shared between everyone who asks. A salesperson's own comes from the caller-scoped count.
    has('dealers') && canApproveDealers(profile) ? dealerCounts(supabase).catch(() => null) : null,
    has('photos') ? logoCount(supabase).catch(() => 0) : 0,
    has('mine') ? supabase.from('product_update_requests').select('id', { count: 'exact', head: true }).eq('submitted_by', profile.id).eq('status', 'PENDING') : null,
  ]);
  const cc = complaintRes ?? { to_inspect: 0, to_decide: 0, to_close: 0 };
  // Only the keys this app still has (the function also returns numbers for modules retired in 028).
  const data = (base.data ?? {}) as Partial<PendingCounts> & { productsAwaitingApproval?: number; productUpdateRequests?: number; myDealerApprovals?: number };
  const counts: PendingCounts = {
    ...NO_PENDING,
    productsNeedMedia: data.productsNeedMedia ?? 0,
    productsNeedPricing: data.productsNeedPricing ?? 0,
    staffNeedPhoto: data.staffNeedPhoto ?? 0,
    staffToVerify: data.staffToVerify ?? 0,
    productsNeedDetails: missing,
    teamStaffNeedPhoto: data.teamStaffNeedPhoto ?? 0,
    dealerApprovals: dealers?.approvals ?? (has('dealers') ? (data.myDealerApprovals ?? 0) : 0),
    dealerSeats: dealers?.seats ?? 0,
    dealerStaff: dealers?.staff ?? 0,
    dealerLogos: logos,
    complaints: has('complaints') ? cc.to_inspect + cc.to_decide : 0,
    productApprovals: has('approvals') ? (data.productsAwaitingApproval ?? 0) + (data.productUpdateRequests ?? 0) : 0,
    myChangesRequested: has('mine') ? (data.myChangesRequested ?? 0) : 0,
  };
  const withGraphics = products.filter(awaitsGraphics).length;
  const mine = has('mine') ? products.filter((p) => p.submitted_by === profile.id && isOwnOpen(p)) : [];
  const myRequests = requests?.count ?? 0;

  counts.waitingOnGraphics = has('waiting') ? withGraphics + counts.teamStaffNeedPhoto : 0;
  counts.mySubmissions = mine.length + myRequests + (updates?.count ?? 0);
  // Red: someone is waiting for this person's answer. Grey: catalogue housekeeping, which never ends and must not hide it.
  counts.decisions =
    counts.dealerApprovals + counts.dealerSeats + counts.dealerStaff + counts.productApprovals + counts.staffToVerify + counts.complaints + counts.productsNeedPricing + counts.myChangesRequested;
  counts.tidy = counts.productsNeedMedia + counts.staffNeedPhoto + counts.teamStaffNeedPhoto + counts.productsNeedDetails + counts.dealerLogos;
  // For the media team the photos and logos are the job itself; finishing old product details is not urgent for anyone.
  counts.total = counts.decisions + (isGraphics(profile) ? counts.productsNeedMedia + counts.staffNeedPhoto + counts.dealerLogos : 0);
  return counts;
});
