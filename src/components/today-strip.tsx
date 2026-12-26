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
 * Home's "Today" strip: one slim row of linked figures (quiet styling for 0 or unreadable counts). From 768 to 1279px it stands
 * beside the actions, so each figure sits over its word there. Counts stay strictly in the caller's own scope.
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
        'flex h-full min-w-0 divide-x divide-line overflow-hidden rounded-card border border-line bg-surface shadow-contact',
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
              'flex min-h-11 min-w-0 basis-auto items-baseline justify-center gap-1.5 px-1 py-2.5 transition-colors hover:bg-tint/55 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:basis-0 md:flex-col md:items-center md:justify-center md:gap-1 xl:flex-row xl:items-baseline xl:gap-2.5 xl:px-4',
              c.lead ? 'grow-[1.1]' : 'grow',
            )}
          >
            <span
              className={cn(
                'leading-none tabular-nums',
                'text-lg tracking-[-0.02em] md:text-[22px]',
                quiet ? 'font-medium text-muted' : 'font-semibold text-ink',
              )}
            >
              {c.count ?? '–'}
            </span>
            <span className={cn('max-w-full min-w-0 truncate text-[13px] leading-snug xl:text-sm', quiet ? 'text-muted' : 'font-medium text-ink-2')}>
              {c.shortLabel === c.label ? (
                c.label
              ) : (
                <>
                  <span className="xl:hidden">{c.shortLabel}</span>
                  <span className="hidden xl:inline">{c.label}</span>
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
    <LoadingRegion label="Loading today" className="h-full min-w-0">
      <Skeleton className="h-[46px] w-full rounded-card md:h-full md:min-h-16" />
    </LoadingRegion>
  );
}
