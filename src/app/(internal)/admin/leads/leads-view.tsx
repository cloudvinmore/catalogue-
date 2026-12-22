'use client';

import Link from '@/components/app-link';
import { useState } from 'react';
import { ArrowRightFromLine, ImageOff, Loader2, SearchX } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { HealthBadge, SegmentBadge } from '@/components/customer-badges';
import { Button } from '@/components/ui/button';
import { SEGMENT_LABEL } from '@/lib/customer-shared';
import { HEALTH_LABEL } from '@/lib/gst/types';
import type { LeadRow } from '@/lib/leads';

const fmt = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** Visitors table (cards on phones) with one-click .xlsx export of exactly the rows shown. */
export function LeadsView({ rows, truncated }: { rows: LeadRow[]; truncated: boolean }) {
  const [busy, setBusy] = useState(false);

  async function exportXlsx() {
    setBusy(true);
    try {
      const XLSX = await import('xlsx');
      const data = rows.map((r) => ({
        'Visitor name': r.name,
        Mobile: r.mobile,
        WhatsApp: r.whatsapp,
        'Business name': r.business,
        Segment: SEGMENT_LABEL[r.segment],
        'Visit count': r.visitCount,
        'Last visited': fmt(r.lastVisited),
        GSTIN: r.gstin,
        'GST health': HEALTH_LABEL[r.health],
        'Assigned salesman': r.salesman,
        'Billing address': r.billing,
        'Shipping address': r.shipping,
        'Visiting card uploaded': r.hasCard ? 'Yes' : 'No',
        'Interested categories': r.categories.join(', '),
        'Interested products': r.products.join(', '),
        'Latest draft or PI': r.latestDoc,
        Channel: r.channels.join(', '),
        Profile: r.profileComplete ? 'Complete' : 'Incomplete',
      }));
      const ws = XLSX.utils.json_to_sheet(data);
      ws['!cols'] = Object.keys(data[0] ?? { a: 1 }).map((k) => ({ wch: Math.min(40, Math.max(12, k.length + 2)) }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Expo leads');
      XLSX.writeFile(wb, `indfurn-expo-leads-${new Date().toISOString().slice(0, 10)}.xlsx`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          <span className="font-semibold text-ink">{rows.length}</span> {rows.length === 1 ? 'visitor' : 'visitors'}
          {truncated ? ', showing the 1,000 most recent. Narrow the filters to see the rest.' : ''}
        </p>
        <Button onClick={exportXlsx} disabled={busy || rows.length === 0}>
          {busy ? <Loader2 className="animate-spin" /> : <ArrowRightFromLine />} Export to Excel
        </Button>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          icon={<SearchX />}
          title="No visitors match these filters"
          actions={
            <Link href="/admin/leads" className="press inline-flex h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-on-primary hover:bg-primary-hover">
              Clear filters
            </Link>
          }
        >
          Widen the dates or pick one segment at a time. Leads appear as soon as staff save a visit.
        </EmptyState>
      ) : (
        <>
          {/* phones: one card per visitor */}
          <ul className="flex flex-col gap-3 md:hidden">
            {rows.map((r) => (
              <li key={r.id} className="rounded-card border border-line bg-surface p-4">
                <div className="flex items-start gap-3">
                  <CardThumb url={r.cardThumb} hasCard={r.hasCard} name={r.name} />
                  <div className="min-w-0 flex-1">
                    <Link href={`/customers/${r.id}`} className="block truncate font-semibold hover:underline">
                      {r.business || r.name}
                    </Link>
                    <p className="truncate text-sm text-muted">
                      {r.business ? `${r.name}, ` : ''}
                      {r.mobile}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <SegmentBadge segment={r.segment} short />
                      {r.gstin ? <HealthBadge status={r.health} /> : null}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-lg leading-tight font-semibold tabular-nums">{r.visitCount}</p>
                    <p className="text-xs text-muted">{r.visitCount === 1 ? 'visit' : 'visits'}</p>
                  </div>
                </div>
                <p className="mt-2 text-xs text-muted">
                  Last visit {fmt(r.lastVisited)}
                  {r.salesman ? `, ${r.salesman}` : ''}
                  {r.channels.length ? `, ${r.channels.join(', ')}` : ''}
                </p>
                {r.profileComplete ? null : <p className="mt-1 text-xs font-semibold text-gold-ink">Profile incomplete</p>}
                {r.categories.length ? <p className="mt-1 text-xs">{r.categories.join(', ')}</p> : null}
              </li>
            ))}
          </ul>

          {/* desktop: table */}
          <div className="hidden overflow-x-auto rounded-card border border-line bg-surface md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line text-xs text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Visitor</th>
                  <th className="px-3 py-3 font-medium">Type</th>
                  <th className="px-3 py-3 font-medium">GST</th>
                  <th className="px-3 py-3 font-medium">Visits</th>
                  <th className="px-3 py-3 font-medium">Last visit</th>
                  <th className="px-3 py-3 font-medium">Salesperson</th>
                  <th className="px-3 py-3 font-medium">Interested in</th>
                  <th className="px-3 py-3 font-medium">Channel</th>
                  <th className="px-3 py-3 font-medium">Profile</th>
                  <th className="px-3 py-3 font-medium">Card</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => (
                  <tr key={r.id} className="align-top hover:bg-paper">
                    <td className="px-4 py-3">
                      <Link href={`/customers/${r.id}`} className="font-semibold hover:underline">
                        {r.business || r.name}
                      </Link>
                      <p className="text-xs text-muted">
                        {r.business ? `${r.name}, ` : ''}
                        {r.mobile}
                      </p>
                    </td>
                    <td className="px-3 py-3">
                      <SegmentBadge segment={r.segment} short />
                    </td>
                    <td className="px-3 py-3">{r.gstin ? <HealthBadge status={r.health} /> : <span className="text-muted">None</span>}</td>
                    <td className="px-3 py-3 font-semibold tabular-nums">{r.visitCount}</td>
                    <td className="px-3 py-3 whitespace-nowrap text-muted">{fmt(r.lastVisited)}</td>
                    <td className="px-3 py-3 text-muted">{r.salesman || 'None'}</td>
                    <td className="max-w-56 px-3 py-3 text-xs">{r.categories.join(', ') || <span className="text-muted">None yet</span>}</td>
                    <td className="px-3 py-3 text-xs text-muted">{r.channels.join(', ') || 'None'}</td>
                    <td className={r.profileComplete ? 'px-3 py-3 text-xs text-muted' : 'px-3 py-3 text-xs font-semibold text-gold-ink'}>{r.profileComplete ? 'Complete' : 'Incomplete'}</td>
                    <td className="px-3 py-3">
                      <CardThumb url={r.cardThumb} hasCard={r.hasCard} name={r.name} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function CardThumb({ url, hasCard, name }: { url: string | null; hasCard: boolean; name: string }) {
  if (url) {
    return (
      <a href={url} target="_blank" rel="noreferrer" className="block h-12 w-[4.5rem] shrink-0 overflow-hidden rounded-card border border-line bg-paper" title="Open visiting card">
        <img src={url} alt={`Visiting card of ${name}`} loading="lazy" className="size-full object-cover" />
      </a>
    );
  }
  return (
    <span className="flex h-12 w-[4.5rem] shrink-0 items-center justify-center rounded-card border border-dashed border-line-strong text-muted" title={hasCard ? 'Card uploaded' : 'No card'}>
      <ImageOff className="size-4" aria-label={hasCard ? 'Card uploaded' : 'No card'} />
    </span>
  );
}
