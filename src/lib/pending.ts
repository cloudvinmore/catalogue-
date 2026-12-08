import 'server-only';
import { cache } from 'react';
import { MEDIA_ACCESS, canAccess, canAnswerStockChecks, pendingTabs } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { NO_PENDING, type PendingCounts } from '@/lib/pending-shared';
import { listProductsForMedia, type MediaListItem } from '@/lib/products';
import type { SessionProfile } from '@/lib/types';

/** Waiting for a photo, or sent back to whoever does photos. */
export const awaitsPhotos = (p: MediaListItem) => p.publish_status === 'PENDING_MEDIA' || p.publish_status === 'CHANGES_REQUESTED';

/**
 * What is waiting for this person. The database scopes the action numbers to the caller; the lists a person only follows (or
 * works as a catalogue editor) are counted from the same price-free rows /pending shows, so a tab and its badge agree.
 * A badge must never take a page down, so a failed read counts as nothing waiting.
 * Cached per render: the shell's badge, Home's banner and /pending's tabs ask once between them.
 */
export const getPendingCounts = cache(async (profile: SessionProfile): Promise<PendingCounts> => {
  const tabs = pendingTabs(profile);
  // Warehouse has no Pending lists, but its stock pings are counted here too (the live badge on Despatch).
  const answersPings = canAnswerStockChecks(profile);
  if (!tabs.length && !answersPings) return NO_PENDING;
  const has = (t: (typeof tabs)[number]) => tabs.includes(t);
  const canReadProductMedia = profile.role === 'super_admin' || canAccess(profile, MEDIA_ACCESS);
  const supabase = await createClient();
  const [base, list, requests] = await Promise.all([
    supabase.rpc('get_pending_verification_counts'),
    canReadProductMedia && (has('photos') || has('waiting') || has('mine')) ? listProductsForMedia({ pendingOnly: true }).catch(() => []) : [],
    has('mine') ? supabase.from('staff_requests').select('id', { count: 'exact', head: true }).eq('submitted_by', profile.id).eq('status', 'PENDING') : null,
  ]);
  const {
    discount_approvals: discounts,
    stock_checks_pending: pings,
    ...rest
  } = (base.data ?? {}) as Partial<PendingCounts> & { discount_approvals?: number; stock_checks_pending?: number };
  const counts: PendingCounts = { ...NO_PENDING, ...rest };
  counts.discountApprovals = has('discounts') ? (discounts ?? 0) : 0;
  counts.stockPings = answersPings ? (pings ?? 0) : 0;
  const products: MediaListItem[] = list;
  const waitingProducts = canReadProductMedia ? products.filter(awaitsPhotos).length : 0;
  const mine = has('mine') ? products.filter((p) => p.submitted_by === profile.id) : [];
  const myRequests = requests?.count ?? 0;

  if (has('photos')) counts.productsNeedMedia = waitingProducts;
  counts.waitingOnGraphics = has('waiting') ? waitingProducts + counts.teamStaffNeedPhoto : 0;
  counts.mySubmissions = mine.length + myRequests;
  // Each item once: a list this person already acts on is not counted again as one they follow.
  counts.total =
    counts.stockPings +
    counts.discountApprovals +
    counts.productsNeedMedia +
    counts.productsNeedPricing +
    counts.staffNeedPhoto +
    counts.staffToVerify +
    counts.teamStaffNeedPhoto +
    (has('photos') ? 0 : has('waiting') ? waitingProducts : 0) +
    (has('pricing') ? 0 : mine.filter((p) => p.publish_status === 'PENDING_PRICING').length) +
    (has('staff-verify') ? 0 : myRequests);
  return counts;
});
