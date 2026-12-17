import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { ComplaintList } from '@/components/complaints/complaint-list';
import { PushOptIn } from '@/components/push-opt-in';
import { buttonVariants } from '@/components/ui/button';
import { requirePermission } from '@/lib/auth/session';
import { queueTickets } from '@/lib/complaints/internal';
import { listComplaintQueue } from '@/lib/complaints/queue';
import { COMPLAINT_FILTERS, matchesFilter, parseComplaintFilter } from '@/lib/complaints/shared';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Dealer complaints' };
export const dynamic = 'force-dynamic';

export default async function ComplaintsPage({ searchParams }: { searchParams: Promise<{ status?: string; scope?: string }> }) {
  const [profile, { status, scope }] = await Promise.all([requirePermission('manage_customers'), searchParams]);
  // `?scope=closed` is the old address of the closed list.
  const filter = parseComplaintFilter(status ?? scope);
  const stage = filter.key === 'all' ? null : filter;
  const rows = await listComplaintQueue('all');
  // A failed read must not look like "nothing registered".
  if (!rows) throw new Error('The complaints could not be loaded.');
  const shown = rows.filter((r) => matchesFilter(filter, r.status));
  const closed = rows.filter((r) => r.status === 'CLOSED' || r.status === 'REJECTED').length;
  const tickets = await queueTickets(shown, profile.full_name);

  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-5">
      <header className="reveal">
        <h1 className="page-title">Dealer complaints</h1>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-3 text-sm text-muted tabular-nums">
          <span>
            {rows.length - closed} open · {closed} closed
          </span>
          {stage ? (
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

      {/* Complaint overview: the counts are the filter. Tap a stage to see it, tap it again for everything. */}
      <nav aria-label="Complaints by stage" className="grid grid-cols-3 gap-2 md:grid-cols-6">
        {COMPLAINT_FILTERS.map((b) => {
          const active = filter.key === b.key;
          return (
            <Link
              key={b.key}
              href={active || b.key === 'all' ? '/complaints' : `/complaints?status=${b.key}`}
              scroll={false}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'press-sm flex min-h-[4.5rem] min-w-0 flex-col justify-between gap-1 rounded-card border p-2.5',
                active ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface hover:border-line-strong',
              )}
            >
              <span className="font-display text-[28px] leading-none font-semibold lining-nums tabular-nums">{rows.filter((r) => matchesFilter(b, r.status)).length}</span>
              <span className={cn('text-[11px] leading-tight font-semibold break-words min-[375px]:text-xs', !active && 'text-ink-2')}>{b.label}</span>
            </Link>
          );
        })}
      </nav>

      <ComplaintList
        key={filter.key}
        tickets={tickets}
        emptyTitle={rows.length && stage ? `Nothing under ${stage.label}` : 'No complaints yet'}
        emptyText={rows.length && stage ? 'Tap All to see every complaint.' : 'Complaints your dealers register show up here.'}
      />
    </div>
  );
}
