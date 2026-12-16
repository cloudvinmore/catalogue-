/**
 * The work queues of the INDFURN Team app (045): return pickups for everyone on the team, then one queue per duty the person
 * holds. Client-safe: names and wording only. The tasks that fill the duty queues arrive with a later migration.
 */
import { OPS_DUTIES, PERMISSION_LABEL, type OpsDuty, type PermissionSet } from '@/lib/auth/permissions';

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
  ops_receiving: { emptyTitle: 'Nothing to receive', emptyText: 'Returns on their way to the warehouse will be listed here for you to check in.' },
  ops_warehouse: { emptyTitle: 'No returns waiting for you', emptyText: 'Returns that need your decision will be listed here, overdue ones first.' },
  ops_service: { emptyTitle: 'No service jobs', emptyText: 'Repairs, spare parts to identify and technical guidance requests will be listed here.' },
  ops_accounts: { emptyTitle: 'No credit notes to record', emptyText: 'Returns that need a credit note reference will be listed here.' },
};

/** The queues this person works from, pickups first. */
export function queuesFor(permissions: PermissionSet): Queue[] {
  const duties = OPS_DUTIES.filter((d) => permissions[d]).map((key): Queue => ({ key, slug: key.replace(/^ops_/, ''), title: PERMISSION_LABEL[key].label, ...DUTY_COPY[key] }));
  return [PICKUP, ...duties];
}
