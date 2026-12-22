import 'server-only';
import { cache } from 'react';
import { unstable_cache } from 'next/cache';
import { MEDIA_ACCESS, canAccess, canApproveDealers, pendingTabs } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { getComplaintCounts } from '@/lib/complaints/queue';
import { needsLogo } from '@/lib/dealer/branding';
import { waitingOnIndfurn } from '@/lib/dealer/requests';
import type { DealerBrandingFirm, DealerOverview } from '@/lib/dealer/shared';
import { NO_PENDING, type PendingCounts } from '@/lib/pending-shared';
import { readMissingDetails, type MediaListItem } from '@/lib/products';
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
 * logos. Each is the same for everyone allowed to see it, so one read is shared by all of them: kept for `seconds`, and dropped
 * early by any revalidatePath('/', 'layout'), which every save that changes them calls. Ask only for a person who has the tab.
 * The window in the key stops an old number being served while a new one is read. A failed read throws, so it is never kept.
 */
export function sharedNumber<T>(name: string, seconds: number, read: () => Promise<T>): Promise<T> {
  return unstable_cache(read, ['pending', name, String(Math.floor(Date.now() / (seconds * 1000)))], { revalidate: seconds })();
}

const detailsCount = (supabase: Client) => sharedNumber('details', 300, async () => (await readMissingDetails(supabase)).size);

/** Short: a dealer registers on their own phone, which refreshes nothing on the staff side. */
const dealerCounts = (supabase: Client) =>
  sharedNumber('dealers', 60, async () => {
    const { data, error } = await supabase.rpc('admin_list_dealers');
    if (error) throw new Error(error.message);
    const { approvals, seats, staff } = waitingOnIndfurn((data as DealerOverview).dealers);
    return { approvals: approvals.length, seats: seats.length, staff: staff.length };
  });

const logoCount = (supabase: Client) =>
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
    complaints: has('complaints') ? cc.to_inspect + cc.to_decide + cc.to_close : 0,
    productApprovals: has('approvals') ? (data.productsAwaitingApproval ?? 0) + (data.productUpdateRequests ?? 0) : 0,
    myChangesRequested: has('mine') ? (data.myChangesRequested ?? 0) : 0,
  };
  const withGraphics = products.filter(awaitsGraphics).length;
  const mine = has('mine') ? products.filter((p) => p.submitted_by === profile.id && isOwnOpen(p)) : [];
  const myRequests = requests?.count ?? 0;

  counts.waitingOnGraphics = has('waiting') ? withGraphics + counts.teamStaffNeedPhoto : 0;
  counts.mySubmissions = mine.length + myRequests + (updates?.count ?? 0);
  // Each item once: a list this person already acts on is not counted again as one they follow.
  counts.total =
    counts.productsNeedMedia +
    counts.productsNeedPricing +
    counts.staffNeedPhoto +
    counts.staffToVerify +
    counts.productsNeedDetails +
    counts.teamStaffNeedPhoto +
    counts.dealerApprovals +
    counts.dealerSeats +
    counts.dealerStaff +
    counts.dealerLogos +
    counts.complaints +
    counts.productApprovals +
    counts.myChangesRequested +
    (has('photos') ? 0 : has('waiting') ? withGraphics : 0) +
    (has('pricing') ? 0 : mine.filter((p) => p.publish_status === 'PENDING_PRICING').length) +
    (has('staff-verify') ? 0 : myRequests);
  return counts;
});
