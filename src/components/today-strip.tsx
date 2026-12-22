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
 * Home's compact "Today" hairline strip: sits inside the unified Home top surface panel as a row of linked metrics with
 * tabular figures (quiet styling for 0 or unreadable counts). Counts stay strictly in the caller's own scope.
 */
export async function TodayStrip({ show, className }: { show: Show; className?: string }) {
  const [followups, drafts, complaints] = await Promise.all([
    show.followups ? countDueFollowups() : null,
    show.drafts ? countDraftOrders() : null,
    show.complaints ? getComplaintCounts().then((c) => c.to_inspect + c.to_decide + c.to_close) : null,
  ]);
  const cells = [
    ...(show.followups ? [{ href: '/customers?date=followups', label: 'Follow-ups', shortLabel: 'Follow-ups', count: followups, lead: true }] : []),
    ...(show.drafts ? [{ href: '/orders?group=draft&all=1', label: 'Draft quotations', shortLabel: 'Drafts', count: drafts, lead: false }] : []),
    ...(show.complaints ? [{ href: '/complaints', label: 'Complaints', shortLabel: 'Complaints', count: complaints, lead: false }] : []),
  ];

  return (
    <nav
      aria-label="Today"
      className={cn(
        'flex min-w-0 divide-x divide-line overflow-hidden rounded-b-panel',
        className,
      )}
    >
      {cells.map((c) => {
        const quiet = !c.count;
        return (
          <Link
            key={c.href}
            href={c.href}
            className={cn(
              'flex min-h-[60px] min-w-0 basis-0 flex-col justify-center gap-0.5 px-3 py-2.5 transition-colors hover:bg-tint/55 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:min-h-[58px] sm:flex-row sm:items-baseline sm:justify-start sm:gap-2.5 sm:px-6 sm:py-3.5 xl:px-7',
              c.lead ? 'grow-[1.2] sm:grow-[1.15]' : 'grow',
            )}
          >
            <span
              className={cn(
                'leading-none tabular-nums',
                c.lead ? 'text-[22px] sm:text-[24px]' : 'text-[20px] sm:text-[22px]',
                quiet ? 'font-normal text-muted' : 'font-semibold tracking-[-0.02em] text-ink',
              )}
            >
              {c.count ?? '–'}
            </span>
            <span className={cn('min-w-0 truncate text-[12px] leading-snug sm:text-[13px]', quiet ? 'font-normal text-muted' : 'font-medium text-ink-2')}>
              {c.shortLabel === c.label ? (
                c.label
              ) : (
                <>
                  <span className="sm:hidden">{c.shortLabel}</span>
                  <span className="hidden sm:inline">{c.label}</span>
                </>
              )}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

export function TodayStripSkeleton() {
  return (
    <LoadingRegion label="Loading today" className="min-w-0 px-4 py-3 sm:px-6 xl:px-7">
      <div className="flex items-center gap-6">
        <Skeleton className="h-6 w-24 rounded-tag" />
        <Skeleton className="h-6 w-28 rounded-tag" />
        <Skeleton className="hidden h-6 w-24 rounded-tag sm:block" />
      </div>
    </LoadingRegion>
  );
}
