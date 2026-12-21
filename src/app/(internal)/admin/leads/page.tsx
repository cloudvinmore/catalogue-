import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import Link from '@/components/app-link';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/form';
import { requireRole } from '@/lib/auth/session';
import { SEGMENTS, SEGMENT_LABEL } from '@/lib/customer-shared';
import { HEALTH_LABEL } from '@/lib/gst/types';
import { listLeads, type LeadFilters } from '@/lib/leads';
import { LeadsView } from './leads-view';

export const metadata: Metadata = { title: 'Expo leads' };

export default async function LeadsPage({ searchParams }: { searchParams: Promise<LeadFilters> }) {
  await requireRole(['super_admin']); // owner only: sales, warehouse and catalogue editors are redirected home
  const sp = await searchParams;
  const { rows, tags, salesmen, truncated } = await listLeads(sp);
  const active = Object.values(sp).some(Boolean);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <PageBackLink href="/admin" label="Admin" />
        <h1 className="page-title">Expo leads</h1>
        <p className="mt-1.5 text-pretty text-muted">Every visitor saved at the expo. Filter, then export the rows you see.</p>
      </div>

      <form method="get" className="grid gap-3 rounded-card border border-line bg-surface p-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Visited from">
          <Input type="date" name="from" defaultValue={sp.from} />
        </Field>
        <Field label="Visited to">
          <Input type="date" name="to" defaultValue={sp.to} />
        </Field>
        <Field label="Event">
          <Select name="tag" defaultValue={sp.tag ?? ''}>
            <option value="">All events</option>
            {tags.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Customer type">
          <Select name="segment" defaultValue={sp.segment ?? ''}>
            <option value="">All types</option>
            {SEGMENTS.map((s) => (
              <option key={s} value={s}>
                {SEGMENT_LABEL[s]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="GST health">
          <Select name="health" defaultValue={sp.health ?? ''}>
            <option value="">Any</option>
            {(['HEALTHY', 'CAUTION', 'HIGH_RISK', 'NOT_CHECKED'] as const).map((h) => (
              <option key={h} value={h}>
                {HEALTH_LABEL[h]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Assigned salesman">
          <Select name="salesman" defaultValue={sp.salesman ?? ''}>
            <option value="">Anyone</option>
            {salesmen.map((s) => (
              <option key={s.id} value={s.id}>
                {s.full_name}
              </option>
            ))}
          </Select>
        </Field>
        <div className="flex items-center gap-3 sm:col-span-2 lg:col-span-3">
          <Button type="submit">Apply filters</Button>
          {active ? (
            <Link href="/admin/leads" className="text-sm text-muted underline-offset-4 hover:text-ink hover:underline">
              Clear filters
            </Link>
          ) : null}
        </div>
      </form>

      <LeadsView rows={rows} truncated={truncated} />
    </div>
  );
}
