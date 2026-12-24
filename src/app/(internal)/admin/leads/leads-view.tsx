'use client';

import Link from '@/components/app-link';
import { useState } from 'react';
import { Download, Loader2, MessageCircle, Phone, SearchX } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { HealthBadge, SegmentBadge } from '@/components/customer-badges';
import { Button, buttonVariants } from '@/components/ui/button';
import { telHref } from '@/lib/complaints/shared';
import { formatMobile, SEGMENT_LABEL, whatsappHref } from '@/lib/customer-shared';
import { HEALTH_LABEL } from '@/lib/gst/types';
import { formatDay, istDay } from '@/lib/ist-date';
import type { LeadRow } from '@/lib/leads';

const fmt = (iso: string) => formatDay(istDay(new Date(iso)));

/** Visitors table (cards on phones) with one-click .xlsx export of exactly the rows shown. */
export function LeadsView({ rows, truncated, filtered, filters }: { rows: LeadRow[]; truncated: boolean; filtered: boolean; filters: React.ReactNode }) {
  const [busy, setBusy] = useState(false);

  async function exportXlsx() {
    setBusy(true);
    try {
      const XLSX = await import('xlsx');
      const data = rows.map((r) => ({
        'Visitor name': r.name,
        Mobile: formatMobile(r.mobile),
        WhatsApp: formatMobile(r.whatsapp),
        'Business name': r.business,
        Segment: SEGMENT_LABEL[r.segment],
        'Expo visits': r.visitCount,
        'Last expo visit': fmt(r.lastVisited),
        GSTIN: r.gstin,
        'GST health': HEALTH_LABEL[r.health],
        'Assigned salesman': r.salesman,
        'Billing address': r.billing,
        'Shipping address': r.shipping,
        'Visiting card uploaded': r.hasCard ? 'Yes' : 'No',
        'Interested categories': r.categories.join(', '),
        'Interested products': r.products.join(', '),
        'Latest draft or PI': r.latestDoc,
        Profile: r.profileComplete ? 'Complete' : 'Incomplete profile',
      }));
      const ws = XLSX.utils.json_to_sheet(data);
      ws['!cols'] = Object.keys(data[0] ?? { a: 1 }).map((k) => ({ wch: Math.min(40, Math.max(12, k.length + 2)) }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Expo leads');
      XLSX.writeFile(wb, `indfurn-expo-leads-${istDay()}.xlsx`);
    } finally {
      setBusy(false);
    }
  }

  const actionCls = buttonVariants({ variant: 'outline' });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-sm text-muted tabular-nums">
          {rows.length} {rows.length === 1 ? 'visitor' : 'visitors'} met at the expo
          {truncated ? ', the 1,000 most recent. Use Filters to see others.' : ''}
        </p>
        {filters}
        <Button variant="outline" className="h-12 max-sm:w-12 max-sm:px-0" onClick={exportXlsx} disabled={busy || rows.length === 0}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />} <span className="max-sm:sr-only">Export to Excel</span>
        </Button>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          icon={<SearchX />}
          title={filtered ? 'No visitors match these filters' : 'No expo visitors yet'}
          actions={
            filtered ? (
              <Link href="/admin/leads" className={buttonVariants({ variant: 'outline' })}>
                Clear filters
              </Link>
            ) : undefined
          }
        >
          {filtered ? 'Choose more days, or fewer filters.' : 'A visitor appears here once staff save an expo visit for them.'}
        </EmptyState>
      ) : (
        <>
          {/* phones and tablets: one card per visitor */}
          <ul className="grid gap-3 md:grid-cols-2 xl:hidden">
            {rows.map((r) => {
              const label = r.business || r.name;
              return (
                <li key={r.id} className="flex flex-col rounded-card border border-line bg-surface p-4">
                  <div className="flex items-start gap-3">
                    <CardThumb url={r.cardThumb} hasCard={r.hasCard} name={r.name} />
                    <div className="min-w-0 flex-1">
                      <Link href={`/customers/${r.id}`} className="block truncate font-semibold hover:underline">
                        {label}
                      </Link>
                      <p className="truncate text-sm text-muted tabular-nums">
                        {r.business ? `${r.name}, ` : ''}
                        {formatMobile(r.mobile)}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <SegmentBadge segment={r.segment} short />
                        {r.gstin ? <HealthBadge status={r.health} /> : null}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-lg leading-tight font-semibold tabular-nums">{r.visitCount}</p>
                      <p className="text-xs text-muted">{r.visitCount === 1 ? 'expo visit' : 'expo visits'}</p>
                    </div>
                  </div>
                  <p className="mt-2 text-[13px] text-muted tabular-nums">
                    Last expo visit {fmt(r.lastVisited)}
                    {r.salesman ? `, ${r.salesman}` : ''}
                  </p>
                  {r.profileComplete ? null : <p className="mt-1 text-[13px] font-medium text-gold-ink">Incomplete profile</p>}
                  {r.categories.length ? <p className="mt-1 text-[13px] text-ink-2">{r.categories.join(', ')}</p> : null}
                  {r.mobile ? (
                    <div className="mt-3 flex gap-2 border-t border-line pt-3">
                      <a href={telHref(r.mobile)} aria-label={`Call ${label}`} className={`${actionCls} flex-1`}>
                        <Phone aria-hidden /> Call
                      </a>
                      <a href={whatsappHref(r.whatsapp || r.mobile)} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${label}`} className={`${actionCls} flex-1`}>
                        <MessageCircle aria-hidden /> WhatsApp
                      </a>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>

          {/* desktop: table */}
          <div className="hidden overflow-x-auto rounded-card border border-line bg-surface xl:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line text-xs text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Visitor</th>
                  <th className="px-3 py-3 font-medium">Type</th>
                  <th className="px-3 py-3 font-medium">GST status</th>
                  <th className="px-3 py-3 font-medium">Expo visits</th>
                  <th className="px-3 py-3 font-medium">Last expo visit</th>
                  <th className="px-3 py-3 font-medium">Salesperson</th>
                  <th className="px-3 py-3 font-medium">Interested in</th>
                  <th className="px-3 py-3 font-medium">Profile</th>
                  <th className="px-3 py-3 font-medium">Contact</th>
                  <th className="px-3 py-3 font-medium">Card</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => {
                  const label = r.business || r.name;
                  return (
                    <tr key={r.id} className="align-top hover:bg-paper">
                      <td className="px-4 py-3">
                        <Link href={`/customers/${r.id}`} className="font-semibold hover:underline">
                          {label}
                        </Link>
                        <p className="text-xs text-muted tabular-nums">
                          {r.business ? `${r.name}, ` : ''}
                          {formatMobile(r.mobile)}
                        </p>
                      </td>
                      <td className="px-3 py-3">
                        <SegmentBadge segment={r.segment} short />
                      </td>
                      <td className="px-3 py-3">{r.gstin ? <HealthBadge status={r.health} /> : null}</td>
                      <td className="px-3 py-3 font-semibold tabular-nums">{r.visitCount}</td>
                      <td className="px-3 py-3 whitespace-nowrap text-muted tabular-nums">{fmt(r.lastVisited)}</td>
                      <td className="px-3 py-3 text-muted">{r.salesman}</td>
                      <td className="max-w-56 px-3 py-3 text-xs">{r.categories.join(', ')}</td>
                      <td className={r.profileComplete ? 'px-3 py-3 text-xs text-muted' : 'px-3 py-3 text-xs font-semibold text-gold-ink'}>
                        {r.profileComplete ? '' : 'Incomplete profile'}
                      </td>
                      <td className="px-3 py-3">
                        {r.mobile ? (
                          <div className="flex items-center gap-1.5">
                            <a href={telHref(r.mobile)} aria-label={`Call ${label}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                              <Phone className="size-3.5" aria-hidden /> Call
                            </a>
                            <a
                              href={whatsappHref(r.whatsapp || r.mobile)}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={`WhatsApp ${label}`}
                              className={buttonVariants({ variant: 'outline', size: 'sm' })}
                            >
                              <MessageCircle className="size-3.5" aria-hidden /> WhatsApp
                            </a>
                          </div>
                        ) : null}
                      </td>
                      <td className="px-3 py-3">
                        <CardThumb url={r.cardThumb} hasCard={r.hasCard} name={r.name} />
                      </td>
                    </tr>
                  );
                })}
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
  return hasCard ? <span className="w-[4.5rem] shrink-0 text-xs text-muted">Card saved</span> : null;
}
