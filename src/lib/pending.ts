import 'server-only';
import { pendingTabs } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { NO_PENDING, type PendingCounts } from '@/lib/pending-shared';
import type { MediaListItem } from '@/lib/products';
import type { SessionProfile } from '@/lib/types';

/** Waiting for a photo, or sent back to whoever does photos. */
export const awaitsPhotos = (p: MediaListItem) => p.publish_status === 'PENDING_MEDIA' || p.publish_status === 'CHANGES_REQUESTED';

/**
 * What is waiting for this person. The database scopes the action numbers to the caller; the lists a person only follows (or
 * works as a catalogue editor) are counted from the same price-free rows /pending shows, so a tab and its badge agree.
 * A badge must never take a page down, so a failed read counts as nothing waiting.
 */
export async function getPendingCounts(profile: SessionProfile): Promise<PendingCounts> {
  const tabs = pendingTabs(profile);
  if (!tabs.length) return NO_PENDING;
  const has = (t: (typeof tabs)[number]) => tabs.includes(t);
  const supabase = await createClient();
  const [base, list, requests] = await Promise.all([
    supabase.rpc('get_pending_verification_counts'),
    has('photos') || has('waiting') || has('mine') ? supabase.rpc('list_products_for_media', { p_pending_only: true }) : null,
    has('mine') ? supabase.from('staff_requests').select('id', { count: 'exact', head: true }).eq('submitted_by', profile.id).eq('status', 'PENDING') : null,
  ]);
  const counts = { ...NO_PENDING, ...((base.data as Partial<PendingCounts> | null) ?? {}) };
  const products = (list?.data ?? []) as MediaListItem[];
  const waiting = products.filter(awaitsPhotos).length;
  const mine = has('mine') ? products.filter((p) => p.submitted_by === profile.id) : [];
  const myRequests = requests?.count ?? 0;

  if (has('photos')) counts.productsNeedMedia = waiting;
  counts.waitingOnGraphics = has('waiting') ? waiting : 0;
  counts.mySubmissions = mine.length + myRequests;
  // Each item once: a list this person already acts on is not counted again as one they follow.
  counts.total =
    counts.productsNeedMedia +
    counts.productsNeedPricing +
    counts.staffNeedPhoto +
    counts.staffToVerify +
    (has('photos') ? 0 : counts.waitingOnGraphics) +
    (has('pricing') ? 0 : mine.filter((p) => p.publish_status === 'PENDING_PRICING').length) +
    (has('staff-verify') ? 0 : myRequests);
  return counts;
}
