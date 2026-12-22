import { PendingSeed } from '@/components/pending-count';
import { staffBellCount, staffQueues } from '@/lib/notifications/inbox';
import { getPendingCounts } from '@/lib/pending';
import type { SessionProfile } from '@/lib/types';

/**
 * Reads the shell's badge numbers (dock Pending, Bell, Workspace waiting counts). It sits inside a Suspense boundary in the layout
 * so the top bar, the dock and the page start streaming without waiting for these queries. `getPendingCounts` and `staffQueues` are
 * cached per request, so the Bell, Workspace, Home's banner and /pending share the same reads with zero extra queries.
 */
export async function PendingCountSeed({ profile }: { profile: SessionProfile }) {
  const [counts, bell, queues] = await Promise.all([getPendingCounts(profile), staffBellCount(profile), staffQueues(profile).catch(() => [])]);
  const workspace: Record<string, number> = {};
  for (const q of queues) {
    if (q.count <= 0) continue;
    if (q.key === 'dealers') workspace['/admin/dealers'] = q.count;
    else if (q.key === 'complaints') workspace['/complaints'] = q.count;
    else if (q.key === 'pending') workspace['/pending'] = q.count;
  }
  return <PendingSeed total={counts.total} bell={bell} workspace={workspace} at={Date.now()} />;
}
