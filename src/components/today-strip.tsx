import Link from '@/components/app-link';
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';
import { canAccess } from '@/lib/auth/permissions';
import { can } from '@/lib/auth/roles';
import type { SessionProfile } from '@/lib/types';
import { getComplaintCounts } from '@/lib/complaints/queue';
import { countDueFollowups } from '@/lib/followups';
import { canOpen } from '@/lib/nav';
import { countDraftOrders } from '@/lib/orders';
import { cn } from '@/lib/utils';

type Show = { followups: boolean; drafts: boolean; complaints: boolean };

/** Which of the three counters this person has. */
export function todayPermissions(profile: SessionProfile): Show {
  return {
    followups: canOpen(profile, '/customers'),
    drafts: canAccess(profile, 'create_orders') && canOpen(profile, '/orders'),
    complaints: can(profile, 'complaints'),
  };
}

/**
 * Home's "what is waiting today": one hairline panel split into linked cells, follow-ups widest. Counts only, each in the
 * person's own scope; a count that could not be read shows a dash, never a zero.
 */
export async function TodayStrip({ show }: { show: Show }) {
  const [followups, drafts, complaints] = await Promise.all([
    show.followups ? countDueFollowups() : null,
    show.drafts ? countDraftOrders() : null,
    show.complaints ? getComplaintCounts().then((c) => c.to_inspect + c.to_decide + c.to_close) : null,
  ]);
  const cells = [
    ...(show.followups ? [{ href: '/customers?date=followups', label: 'Follow-ups', count: followups, lead: true }] : []),
    ...(show.drafts ? [{ href: '/orders?group=draft&all=1', label: 'Draft quotations', count: drafts, lead: false }] : []),
    ...(show.complaints ? [{ href: '/complaints', label: 'Complaints', count: complaints, lead: false }] : []),
  ];

  return (
    <section aria-label="Today" className="flex min-w-0 divide-x divide-line overflow-hidden rounded-card border border-line bg-surface shadow-contact">
      {cells.map((c) => (
        <Link
          key={c.href}
          href={c.href}
          className={cn(
            'flex min-h-[88px] min-w-0 basis-0 flex-col justify-between gap-2 px-3 py-3 transition-colors hover:bg-tint/55 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:px-4',
            c.lead ? 'grow-[1.4]' : 'grow',
          )}
        >
          <span className={cn('leading-none font-semibold tracking-[-0.02em] text-ink', c.lead ? 'text-[40px]' : 'text-[28px]', !c.count && 'text-muted')}>
            {c.count ?? '–'}
          </span>
          <span className="text-[13px] leading-snug font-medium text-pretty text-ink-2">{c.label}</span>
        </Link>
      ))}
    </section>
  );
}

export function TodayStripSkeleton() {
  return (
    <LoadingRegion label="Loading today" className="min-w-0">
      <Skeleton className="h-[88px] w-full rounded-card" />
    </LoadingRegion>
  );
}
