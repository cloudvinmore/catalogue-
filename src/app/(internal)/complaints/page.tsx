import type { Metadata } from 'next';
import Link from 'next/link';
import { ComplaintList } from '@/components/complaints/complaint-list';
import { requirePermission } from '@/lib/auth/session';
import { listComplaintsInternal } from '@/lib/complaints/internal';

export const metadata: Metadata = { title: 'Dealer complaints' };
export const dynamic = 'force-dynamic';

export default async function ComplaintsPage({ searchParams }: { searchParams: Promise<{ scope?: string }> }) {
  await requirePermission('manage_customers');
  const { scope } = await searchParams;
  const closed = scope === 'closed';
  const rows = await listComplaintsInternal(closed ? 'closed' : 'open');
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <header className="reveal">
        <h1 className="page-title">Dealer complaints</h1>
        <p className="mt-1 text-sm text-muted">Complaints from your dealers. Approvers see every dealer.</p>
      </header>
      <nav aria-label="Complaint lists" className="flex gap-2 text-sm font-semibold">
        <Link href="/complaints" aria-current={!closed ? 'page' : undefined} className={`inline-flex min-h-11 items-center rounded-full px-4 ${!closed ? 'bg-primary/[0.09] text-ink' : 'text-ink-2'}`}>
          Open
        </Link>
        <Link href="/complaints?scope=closed" aria-current={closed ? 'page' : undefined} className={`inline-flex min-h-11 items-center rounded-full px-4 ${closed ? 'bg-primary/[0.09] text-ink' : 'text-ink-2'}`}>
          Closed
        </Link>
      </nav>
      <ComplaintList rows={rows} empty={closed ? 'No closed complaints' : 'No open complaints'} />
    </div>
  );
}
