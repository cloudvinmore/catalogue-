import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { Plus } from 'lucide-react';
import { ComplaintList } from '@/components/complaints/complaint-list';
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
  if (!rows) throw new Error('Unable to load the complaints.');
  const shown = rows.filter((r) => matchesFilter(filter, r.status));
  const tickets = await queueTickets(shown, profile.full_name);

  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-5">
      <header className="reveal flex items-center justify-between gap-3">
        <h1 className="page-title min-w-0">Complaints</h1>
        <Link href="/complaints/new" aria-label="Register a complaint for a dealer" className={cn(buttonVariants(), 'shrink-0')}>
          <Plus aria-hidden /> Register complaint
        </Link>
      </header>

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
                active ? 'border-primary bg-primary text-on-primary shadow-lift' : 'border-line bg-surface hover:border-line-strong',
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
        emptyTitle={rows.length && stage ? `No complaints at ${stage.label}` : 'No complaints'}
        emptyText={rows.length && stage ? 'Select the highlighted stage to view all complaints.' : 'Complaints registered by your dealers appear here.'}
      />
    </div>
  );
}
