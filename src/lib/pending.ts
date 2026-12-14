import 'server-only';
import { cache } from 'react';
import { MEDIA_ACCESS, canAccess, pendingTabs } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { listDealerBranding, needsLogo } from '@/lib/dealer/branding';
import { dealerRequests } from '@/lib/dealer/requests';
import { NO_PENDING, type PendingCounts } from '@/lib/pending-shared';
import { listMissingDetails, listProductsForMedia, type MediaListItem } from '@/lib/products';
import type { SessionProfile } from '@/lib/types';

/** With Graphics: waiting for a photo, or sent back to be fixed. */
export const awaitsGraphics = (p: MediaListItem) => p.publish_status === 'PENDING_MEDIA' || p.publish_status === 'CHANGES_REQUESTED';

/** The shared photo queue: a sent-back product is its submitter's own job (My submissions), not everyone's. */
export const awaitsPhotos = (p: MediaListItem) => p.publish_status === 'PENDING_MEDIA' || (p.publish_status === 'CHANGES_REQUESTED' && !p.submitted_by);

/** Still on its way for whoever sent it. */
export const isOwnOpen = (p: MediaListItem) => p.publish_status !== 'PUBLISHED' && p.publish_status !== 'REJECTED';

/**
 * What is waiting for this person. The database scopes the action numbers to the caller; the lists a person only follows (or
 * works as a catalogue editor) are counted from the same price-free rows /pending shows, so a tab and its badge agree.
 * A badge must never take a page down, so a failed read counts as nothing waiting.
 * Cached per render: the shell's badge, Home's banner and /pending's tabs ask once between them.
 */
export const getPendingCounts = cache(async (profile: SessionProfile): Promise<PendingCounts> => {
  const tabs = pendingTabs(profile);
  if (!tabs.length) return NO_PENDING;
  const has = (t: (typeof tabs)[number]) => tabs.includes(t);
  const canReadProductMedia = profile.role === 'super_admin' || canAccess(profile, MEDIA_ACCESS);
  const supabase = await createClient();
  const [base, list, requests, missing, complaintRes, dealers, firms, updates] = await Promise.all([
    supabase.rpc('get_pending_verification_counts'),
    canReadProductMedia && (has('photos') || has('waiting') || has('mine')) ? listProductsForMedia({ pendingOnly: true }).catch(() => []) : [],
    has('mine') ? supabase.from('staff_requests').select('id', { count: 'exact', head: true }).eq('submitted_by', profile.id).eq('status', 'PENDING') : null,
    has('details') ? listMissingDetails().then((m) => m.size).catch(() => 0) : 0,
    has('complaints') ? supabase.rpc('get_complaint_counts') : null,
    has('dealers') ? dealerRequests() : null,
    has('photos') ? listDealerBranding() : null,
    has('mine') ? supabase.from('product_update_requests').select('id', { count: 'exact', head: true }).eq('submitted_by', profile.id).eq('status', 'PENDING') : null,
  ]);
  const cc = (complaintRes?.data ?? {}) as { to_inspect?: number; to_decide?: number; to_close?: number };
  // Only the keys this app still has (the function also returns numbers for modules retired in 028).
  const data = (base.data ?? {}) as Partial<PendingCounts> & { productsAwaitingApproval?: number; productUpdateRequests?: number };
  const counts: PendingCounts = {
    ...NO_PENDING,
    productsNeedMedia: data.productsNeedMedia ?? 0,
    productsNeedPricing: data.productsNeedPricing ?? 0,
    staffNeedPhoto: data.staffNeedPhoto ?? 0,
    staffToVerify: data.staffToVerify ?? 0,
    productsNeedDetails: missing,
    teamStaffNeedPhoto: data.teamStaffNeedPhoto ?? 0,
    dealerApprovals: dealers?.approvals.length ?? 0,
    dealerSeats: dealers?.seats.length ?? 0,
    dealerStaff: dealers?.staff.length ?? 0,
    dealerLogos: firms?.filter(needsLogo).length ?? 0,
    complaints: has('complaints') ? (cc.to_inspect ?? 0) + (cc.to_decide ?? 0) + (cc.to_close ?? 0) : 0,
    productApprovals: has('approvals') ? (data.productsAwaitingApproval ?? 0) + (data.productUpdateRequests ?? 0) : 0,
    myChangesRequested: has('mine') ? (data.myChangesRequested ?? 0) : 0,
  };
  const products: MediaListItem[] = list;
  const photoQueue = canReadProductMedia ? products.filter(awaitsPhotos).length : 0;
  const withGraphics = canReadProductMedia ? products.filter(awaitsGraphics).length : 0;
  const mine = has('mine') ? products.filter((p) => p.submitted_by === profile.id && isOwnOpen(p)) : [];
  const myRequests = requests?.count ?? 0;

  if (has('photos')) counts.productsNeedMedia = photoQueue;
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
