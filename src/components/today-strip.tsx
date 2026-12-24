import Link from '@/components/app-link';
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';
import { canAccess } from '@/lib/auth/permissions';
import { can } from '@/lib/auth/roles';
import type { SessionProfile } from '@/lib/types';
import { countOpenComplaints } from '@/lib/complaints/queue';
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
    show.complaints ? countOpenComplaints() : null,
  ]);
  const cells = [
    ...(show.followups ? [{ href: '/customers?tab=followups', label: followups === 1 ? 'Follow-up due' : 'Follow-ups due', shortLabel: followups === 1 ? 'Follow-up due' : 'Follow-ups due', count: followups, lead: true }] : []),
    ...(show.drafts ? [{ href: '/orders?status=draft&all=1', label: drafts === 1 ? 'Draft quotation' : 'Draft quotations', shortLabel: drafts === 1 ? 'Draft' : 'Drafts', count: drafts, lead: false }] : []),
    ...(show.complaints ? [{ href: '/complaints', label: complaints === 1 ? 'Open complaint' : 'Open complaints', shortLabel: complaints === 1 ? 'Complaint' : 'Complaints', count: complaints, lead: false }] : []),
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
              'flex min-h-12 min-w-0 basis-auto items-baseline justify-center gap-1 px-1 py-3 transition-colors sm:basis-0 hover:bg-tint/55 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:min-h-[58px] sm:justify-start sm:gap-2.5 sm:px-6 sm:py-3.5 xl:px-7',
              c.lead ? 'grow-[1.1]' : 'grow',
            )}
          >
            <span
              className={cn(
                'leading-none tabular-nums',
                'text-xl tracking-[-0.02em] sm:text-2xl',
                quiet ? 'font-medium text-muted' : 'font-semibold text-ink',
              )}
            >
              {c.count ?? '–'}
            </span>
            <span className={cn('min-w-0 truncate text-[13px] leading-snug sm:text-sm', quiet ? 'text-muted' : 'font-medium text-ink-2')}>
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
