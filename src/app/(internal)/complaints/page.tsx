import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { ComplaintList } from '@/components/complaints/complaint-list';
import { PushOptIn } from '@/components/push-opt-in';
import { buttonVariants } from '@/components/ui/button';
import { requirePermission } from '@/lib/auth/session';
import { queueTickets } from '@/lib/complaints/internal';
import { listComplaintQueue } from '@/lib/complaints/queue';
import { parseStaffBucket, STAFF_BUCKETS, type ComplaintStatus } from '@/lib/complaints/shared';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Dealer complaints' };
export const dynamic = 'force-dynamic';

export default async function ComplaintsPage({ searchParams }: { searchParams: Promise<{ status?: string; scope?: string }> }) {
  const [profile, { status, scope }] = await Promise.all([requirePermission('manage_customers'), searchParams]);
  // `?scope=closed` is the old address of the closed list.
  const bucket = parseStaffBucket(status ?? scope);
  const rows = await listComplaintQueue('all');
  // A failed read must not look like "nothing registered".
  if (!rows) throw new Error('The complaints could not be loaded.');
  const inBucket = (statuses: readonly ComplaintStatus[]) => rows.filter((r) => statuses.includes(r.status));
  const shown = bucket ? inBucket(bucket.statuses) : rows;
  const tickets = await queueTickets(shown, profile.full_name);

  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-5">
      <header className="reveal">
        <h1 className="page-title">Dealer complaints</h1>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-3 text-sm text-muted tabular-nums">
          <span>
            {shown.length} {shown.length === 1 ? 'complaint' : 'complaints'}
            {bucket ? ` under ${bucket.label}` : ''}
          </span>
          {bucket ? (
            <Link href="/complaints" className="inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline">
              Show all
            </Link>
          ) : null}
        </p>
        <Link href="/complaints/new" className={cn(buttonVariants({ variant: 'outline' }), 'mt-3')}>
          Register for a dealer
        </Link>
      </header>

      <PushOptIn userId={profile.id} note="Your phone tells you the moment a dealer registers a complaint." />

      {/* The counts are the filter: tap one to see that pile, tap it again for everything. */}
      <nav aria-label="Filter by stage" className="grid grid-cols-4 gap-2">
        {STAFF_BUCKETS.map((b) => {
          const active = bucket?.key === b.key;
          return (
            <Link
              key={b.key}
              href={active ? '/complaints' : `/complaints?status=${b.key}`}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'press-sm flex min-h-20 min-w-0 flex-col justify-between gap-1 rounded-card border p-2.5 sm:p-3.5',
                active ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface hover:border-line-strong',
              )}
            >
              <span className="font-display text-[32px] leading-none font-semibold lining-nums tabular-nums">{inBucket(b.statuses).length}</span>
              <span className={cn('text-[11px] leading-tight font-semibold text-balance sm:text-[13px]', !active && 'text-ink-2')}>{b.label}</span>
            </Link>
          );
        })}
      </nav>

      <ComplaintList
        key={bucket?.key ?? 'all'}
        tickets={tickets}
        emptyTitle={rows.length && bucket ? `Nothing under ${bucket.label}` : 'No complaints yet'}
        emptyText={rows.length && bucket ? 'Tap the same count again to see every complaint.' : 'Complaints your dealers register show up here.'}
      />
    </div>
  );
}
