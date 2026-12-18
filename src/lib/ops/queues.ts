/**
 * The work queues of the INDFURN Team app (045): return pickups for whoever handles them, then one queue per duty the person
 * holds. Client-safe: names and wording only. The tasks in the duty queues come from complaint_tasks (046).
 */
import { OPS_DUTIES, PERMISSION_LABEL, canHandleReturnPickup, type OpsDuty } from '@/lib/auth/permissions';
import type { SessionProfile } from '@/lib/types';

export type QueueKey = 'pickup' | OpsDuty;

export type Queue = {
  key: QueueKey;
  /** The `?duty=` value on /ops/jobs. */
  slug: string;
  title: string;
  emptyTitle: string;
  emptyText: string;
};

const PICKUP: Queue = {
  key: 'pickup',
  slug: 'pickup',
  title: 'Return pickups',
  emptyTitle: 'No pickups assigned',
  emptyText: 'When you reach the dealer to collect a return, scan the pickup QR on their phone.',
};

const DUTY_COPY: Record<OpsDuty, { emptyTitle: string; emptyText: string }> = {
  ops_dispatch: { emptyTitle: 'Nothing to dispatch', emptyText: 'Pickups to arrange, replacements and spare parts to send out will be listed here.' },
  ops_receiving: { emptyTitle: 'Nothing to receive', emptyText: 'Returns are listed here as soon as the collector scans the dealer’s pickup QR.' },
  ops_warehouse: { emptyTitle: 'No returns waiting for you', emptyText: 'Returns are listed here once they are picked up, the ones due first at the top.' },
  ops_service: { emptyTitle: 'No service jobs', emptyText: 'Repairs, spare parts to identify and technical guidance requests will be listed here.' },
  ops_accounts: { emptyTitle: 'No credit notes to record', emptyText: 'Returns that need a credit note number will be listed here.' },
};

/** The queues this person works from, pickups first. Empty for a Production or Support login. */
export function queuesFor(profile: Pick<SessionProfile, 'role' | 'department' | 'permissions'>): Queue[] {
  const duties = OPS_DUTIES.filter((d) => profile.permissions[d]).map((key): Queue => ({ key, slug: key.replace(/^ops_/, ''), title: PERMISSION_LABEL[key].label, ...DUTY_COPY[key] }));
  return canHandleReturnPickup(profile) ? [PICKUP, ...duties] : duties;
}
