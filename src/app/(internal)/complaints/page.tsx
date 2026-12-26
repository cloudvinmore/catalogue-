import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { Plus, Store } from 'lucide-react';
import { ComplaintList } from '@/components/complaints/complaint-list';
import { CountPills } from '@/components/list-tools';
import { EmptyState } from '@/components/ui/empty-state';
import { buttonVariants } from '@/components/ui/button';
import { canApproveDealers } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { queueTickets } from '@/lib/complaints/internal';
import { listComplaintQueue } from '@/lib/complaints/queue';
import { ageText, complaintAge, COMPLAINT_STAGES, matchesFilter, parseComplaintFilter, type ComplaintStatus } from '@/lib/complaints/shared';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Dealer complaints' };
export const dynamic = 'force-dynamic';

const isOpen = (s: ComplaintStatus) => s !== 'CLOSED' && s !== 'REJECTED';

export default async function ComplaintsPage({ searchParams }: { searchParams: Promise<{ status?: string; scope?: string }> }) {
  const [profile, { status, scope }] = await Promise.all([requirePermission('manage_customers'), searchParams]);
  const rows = await listComplaintQueue('all');
  // A failed read must not look like "nothing registered".
  if (!rows) throw new Error('Unable to load the complaints.');
  // `?scope=closed` is the old address of the closed list. Without a stage the page shows what is still open.
  const asked = status ?? scope;
  const stage = asked && asked !== 'open' && asked !== 'all' ? parseComplaintFilter(asked) : null;
  const filter = stage?.key === 'all' ? null : stage;
  const everything = asked === 'all';
  const openRows = rows.filter((r) => isOpen(r.status));
  const shown = filter ? rows.filter((r) => matchesFilter(filter, r.status)) : everything ? rows : openRows;
  const [tickets, firms] = await Promise.all([queueTickets(shown, profile.full_name, canApproveDealers(profile)), rows.length ? null : hasFirms()]);
  const noDealers = firms === false;
  const oldest = openRows.length ? Math.max(...openRows.map((r) => complaintAge(r.created_at))) : 0;

  return (
    <div className="mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="page-title">Complaints</h1>
          {rows.length ? (
            <p className="mt-1 text-sm text-muted tabular-nums">
              {openRows.length} open{openRows.length && oldest ? `, oldest ${ageText(oldest)}` : ''}
            </p>
          ) : null}
        </div>
        {noDealers ? null : (
          <Link href="/complaints/new" aria-label="New complaint for a dealer" className={cn(buttonVariants(), 'shrink-0 px-4')}>
            <Plus aria-hidden /> New complaint
          </Link>
        )}
      </header>

      {rows.length ? (
        <CountPills
          label="Complaints by stage"
          items={[
            // No number here: it is the total of the stages beside it, and the line under the title already gives it.
            { key: 'open', label: 'All open', href: '/complaints', on: !filter && !everything },
            ...COMPLAINT_STAGES.map((s) => ({ key: s.key, label: s.label, count: rows.filter((r) => (s.statuses as readonly string[]).includes(r.status)).length, href: `/complaints?status=${s.key}`, on: filter?.key === s.key })).filter((p) => p.count || p.on),
          ]}
        />
      ) : null}

      {noDealers ? (
        <EmptyState icon={<Store />} title="You have no partner dealers assigned yet">
          Ask your manager to assign a dealer to you. Their complaints then appear here.
        </EmptyState>
      ) : (
        <ComplaintList
          key={filter?.key ?? (everything ? 'all' : 'open')}
          tickets={tickets}
          emptyTitle={!rows.length ? 'No complaints' : filter ? `No complaints under ${filter.label}` : 'No open complaints'}
          emptyText={rows.length ? 'Closed complaints are kept under Closed.' : 'Complaints from your dealers appear here.'}
        />
      )}
    </div>
  );
}

/** Whether there is any dealer this person could register a complaint for. A failed read keeps the button. */
async function hasFirms(): Promise<boolean> {
  const { data, error } = await (await createClient()).rpc('sales_list_complaint_firms');
  return error ? true : Boolean((data as unknown[] | null)?.length);
}
