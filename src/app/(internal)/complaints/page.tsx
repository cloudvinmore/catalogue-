import type { Metadata } from 'next';
import { ComplaintList } from '@/components/complaints/complaint-list';
import { PillLinks } from '@/components/pill-links';
import { requirePermission } from '@/lib/auth/session';
import { listComplaintsInternal, toComplaintTickets } from '@/lib/complaints/internal';
import { COMPLAINT_FILTERS, matchesFilter, parseComplaintFilter } from '@/lib/complaints/shared';

export const metadata: Metadata = { title: 'Dealer complaints' };
export const dynamic = 'force-dynamic';

export default async function ComplaintsPage({ searchParams }: { searchParams: Promise<{ status?: string; scope?: string }> }) {
  await requirePermission('manage_customers');
  const { status, scope } = await searchParams;
  // `?scope=closed` is the old address of the closed list.
  const filter = parseComplaintFilter(status ?? (scope === 'closed' ? 'closed' : undefined));
  const [open, closed] = await Promise.all([listComplaintsInternal('open'), listComplaintsInternal('closed')]);
  const rows = [...open, ...closed].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const shown = rows.filter((r) => matchesFilter(filter, r.status));
  const tickets = await toComplaintTickets(shown);

  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-5">
      <header className="reveal">
        <h1 className="page-title">Dealer complaints</h1>
        <p className="mt-1.5 text-sm text-muted tabular-nums">
          {shown.length} {shown.length === 1 ? 'complaint' : 'complaints'}
          {filter.key === 'all' ? '' : ` under ${filter.label}`}
        </p>
      </header>
      <PillLinks
        label="Filter by status"
        layoutId="complaint-filter"
        current={filter.key}
        items={COMPLAINT_FILTERS.map((f) => ({ key: f.key, label: f.label, href: f.key === 'all' ? '/complaints' : `/complaints?status=${f.key}` }))}
      />
      <ComplaintList
        key={filter.key}
        tickets={tickets}
        emptyTitle={rows.length ? `Nothing under ${filter.label}` : 'No complaints yet'}
        emptyText={rows.length ? 'Choose All to see every complaint.' : 'Complaints your dealers register show up here.'}
      />
    </div>
  );
}
