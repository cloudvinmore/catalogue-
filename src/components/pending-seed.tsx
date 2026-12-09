import { PendingSeed } from '@/components/pending-count';
import { getPendingCounts } from '@/lib/pending';
import type { SessionProfile } from '@/lib/types';

/**
 * Reads the Pending numbers for the shell's badges. It sits inside a Suspense boundary in the layout so the top bar, the dock and
 * the page start streaming without waiting for these queries (up to five per request for an owner or a catalogue editor). The
 * count is cached per request, so Home's banner and /pending reuse the same read.
 */
export async function PendingCountSeed({ profile }: { profile: SessionProfile }) {
  const counts = await getPendingCounts(profile);
  return <PendingSeed total={counts.total} />;
}
