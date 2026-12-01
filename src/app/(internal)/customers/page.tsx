import type { Metadata } from 'next';
import Link from 'next/link';
import { Search, UserPlus } from 'lucide-react';
import { HealthBadge, SegmentBadge } from '@/components/customer-badges';
import { buttonVariants } from '@/components/ui/button';
import { requirePermission } from '@/lib/auth/session';
import { listCustomers } from '@/lib/customers';
import { SEGMENTS, SEGMENT_LABEL } from '@/lib/customer-shared';
import { HEALTH_LABEL } from '@/lib/gst/types';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Customers' };

const PAGE = 40;
type Search = { q?: string; segment?: string; health?: string; show?: string };
const HEALTHS = ['HEALTHY', 'CAUTION', 'HIGH_RISK', 'NOT_CHECKED'] as const;

const chip = 'shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors';

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requirePermission('manage_customers'); // warehouse is redirected home, never shown a customer
  const sp = await searchParams;
  const limit = Math.min(Math.max(Number(sp.show) || PAGE, PAGE), 400);
  const q = sp.q?.trim().slice(0, 60) || undefined;
  const { rows, hasMore } = await listCustomers({ q, segment: sp.segment, health: sp.health, limit });

  const href = (patch: Partial<Search>) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries({ q, segment: sp.segment, health: sp.health, ...patch })) if (v) next.set(k, String(v));
    const qs = next.toString();
    return qs ? `/customers?${qs}` : '/customers';
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="page-title">Customers</h1>
          <p className="text-muted">Dealers and visitors saved from every visit.</p>
        </div>
        <Link href="/customers/new" className={cn(buttonVariants(), 'shrink-0')}>
          <UserPlus /> New visit
        </Link>
      </div>

      <form action="/customers" role="search" className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <input
          name="q"
          defaultValue={q}
          placeholder="Name, business, mobile or GSTIN"
          aria-label="Search customers"
          autoComplete="off"
          className="h-12 w-full rounded-full border border-line-strong bg-white pr-4 pl-10 text-[15px] focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-primary"
        />
        {sp.segment ? <input type="hidden" name="segment" value={sp.segment} /> : null}
        {sp.health ? <input type="hidden" name="health" value={sp.health} /> : null}
      </form>

      <div className="flex flex-col gap-2">
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0" aria-label="Customer type">
          <Link href={href({ segment: undefined })} aria-current={!sp.segment ? 'true' : undefined} className={cn(chip, !sp.segment ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface hover:border-line-strong')}>
            All types
          </Link>
          {SEGMENTS.map((s) => (
            <Link key={s} href={href({ segment: s })} aria-current={sp.segment === s ? 'true' : undefined} className={cn(chip, sp.segment === s ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface hover:border-line-strong')}>
              {SEGMENT_LABEL[s]}
            </Link>
          ))}
        </div>
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0" aria-label="GST health">
          <Link href={href({ health: undefined })} aria-current={!sp.health ? 'true' : undefined} className={cn(chip, !sp.health ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface hover:border-line-strong')}>
            Any GST health
          </Link>
          {HEALTHS.map((h) => (
            <Link key={h} href={href({ health: h })} aria-current={sp.health === h ? 'true' : undefined} className={cn(chip, sp.health === h ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface hover:border-line-strong')}>
              {HEALTH_LABEL[h]}
            </Link>
          ))}
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-surface p-10 text-center">
          <p className="font-semibold">{q || sp.segment || sp.health ? 'No customer matches.' : 'No customers yet.'}</p>
          <p className="mt-1 text-sm text-muted">{q || sp.segment || sp.health ? 'Try another name or number, or clear the filters.' : 'Start a visit and the visitor is saved here.'}</p>
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
          {rows.map((c) => (
            <li key={c.id}>
              <Link href={`/customers/${c.id}`} className="flex items-center gap-3 px-4 py-3.5 hover:bg-paper">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{c.business_name || c.full_name}</p>
                  <p className="truncate text-sm text-muted">
                    {c.business_name ? `${c.full_name}, ` : ''}
                    {c.mobile_number}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <SegmentBadge segment={c.segment} short />
                    {c.gstin ? <HealthBadge status={c.gst_health_status} /> : null}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-lg leading-tight font-semibold tabular-nums">{c.visit_count}</p>
                  <p className="text-xs text-muted">{c.visit_count === 1 ? 'visit' : 'visits'}</p>
                  <p className="mt-0.5 text-xs text-muted">{new Date(c.last_visited_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {hasMore ? (
        <Link href={href({ show: String(limit + PAGE) })} scroll={false} className={cn(buttonVariants({ variant: 'outline' }), 'self-center')}>
          Show more customers
        </Link>
      ) : null}
    </div>
  );
}
