import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { requireRole } from '@/lib/auth/session';
import { listLeads, type LeadFilters } from '@/lib/leads';
import { LeadFilterButton } from './lead-filters';
import { LeadsView } from './leads-view';

export const metadata: Metadata = { title: 'Expo leads' };

export default async function LeadsPage({ searchParams }: { searchParams: Promise<LeadFilters> }) {
  await requireRole(['super_admin']); // owner only: sales, warehouse and catalogue editors are redirected home
  const sp = await searchParams;
  const { rows, tags, salesmen, truncated } = await listLeads(sp);
  const active = Object.values(sp).some(Boolean);

  return (
    <div className="flex flex-col gap-4 pb-24 lg:pb-10">
      <div>
        <PageBackLink href="/admin" label="Admin" />
        <h1 className="page-title">Expo leads</h1>
      </div>

      <LeadsView rows={rows} truncated={truncated} filtered={active} filters={<LeadFilterButton values={sp} tags={tags} salesmen={salesmen} />} />
    </div>
  );
}
