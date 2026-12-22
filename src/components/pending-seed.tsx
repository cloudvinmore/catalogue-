import { PendingSeed } from '@/components/pending-count';
import { staffBellCount } from '@/lib/notifications/inbox';
import { getPendingCounts } from '@/lib/pending';
import type { SessionProfile } from '@/lib/types';

/**
 * Reads the shell's badge numbers (dock Pending, Bell). It sits inside a Suspense boundary in the layout so the top bar, the dock
 * and the page start streaming without waiting for these queries (several per request for an owner or a catalogue editor). The
 * Pending count is cached per request, so the Bell, Home's banner and /pending reuse the same read.
 */
export async function PendingCountSeed({ profile }: { profile: SessionProfile }) {
  const [counts, bell] = await Promise.all([getPendingCounts(profile), staffBellCount(profile)]);
  return <PendingSeed total={counts.total} bell={bell} at={Date.now()} />;
}
