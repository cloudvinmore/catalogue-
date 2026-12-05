import type { Metadata } from 'next';
import Link from 'next/link';
import { CheckCircle2, MessageCircle, Phone, Search, SearchX, UserPlus, UsersRound, Zap } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { EndCustomerVisitButton } from '@/components/attending-actions';
import { HealthBadge, HealthDot, SegmentBadge } from '@/components/customer-badges';
import { groupByMonth, LedgerPanel, ledgerRow } from '@/components/ledger';
import { buttonVariants } from '@/components/ui/button';
import { requirePermission } from '@/lib/auth/session';
import { canWorkOrders } from '@/lib/auth/permissions';
import { navPlacement } from '@/lib/nav';
import { getActiveCustomer } from '@/lib/customer-session';
import { getCustomerDetail, listCustomers } from '@/lib/customers';
import { SEGMENTS, SEGMENT_LABEL, SEGMENT_SHORT, SESSION_BRAND_LABEL, type Segment, type SessionBrand } from '@/lib/customer-shared';
import { HEALTH_LABEL } from '@/lib/gst/types';
import { cn, safeNextPath } from '@/lib/utils';

export const metadata: Metadata = { title: 'Customers' };

const PAGE = 40;
type Search = { q?: string; segment?: string; health?: string; show?: string; browse?: string; find?: string; next?: string; incomplete?: string };
const HEALTHS = ['HEALTHY', 'CAUTION', 'HIGH_RISK', 'NOT_CHECKED'] as const;

const chip = 'press hit-44 inline-flex h-10 shrink-0 items-center whitespace-nowrap rounded-full border px-4 text-[13.5px] font-medium';
const lastSeen = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Search> }) {
  const profile = await requirePermission('manage_customers'); // warehouse is redirected home, never shown a customer
  // "Their orders" only where the nav does not already offer Orders (bottom bar: never; sidebar only: until 1024px).
  const ordersPlacement = canWorkOrders(profile) ? navPlacement(profile, '/orders') : 'bar';
  const sp = await searchParams;
  const limit = Math.min(Math.max(Number(sp.show) || PAGE, PAGE), 400);
  const q = sp.q?.trim().slice(0, 60) || undefined;
  const activeCustomer = await getActiveCustomer();
  const finding = sp.find === '1';
  const next = safeNextPath(sp.next, '') || undefined; // the product that sent them here, carried to "Start new visit"
  const nextQuery = next ? `?next=${encodeURIComponent(next)}` : '';
  const incomplete = sp.incomplete === '1';
  const showDirectory = !activeCustomer || finding || incomplete || Boolean(q || sp.segment || sp.health || sp.browse === '1');

  const [{ rows, hasMore }, activeDetail] = await Promise.all([
    showDirectory ? listCustomers({ q, segment: sp.segment, health: sp.health, incomplete, limit }) : Promise.resolve({ rows: [], hasMore: false }),
    activeCustomer ? getCustomerDetail(activeCustomer.customerId) : Promise.resolve(null),
  ]);

  const href = (patch: Partial<Search>) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries({ q, segment: sp.segment, health: sp.health, browse: sp.browse, find: sp.find, next, incomplete: sp.incomplete, ...patch })) if (v) next.set(k, String(v));
    const qs = next.toString();
    return qs ? `/customers?${qs}` : '/customers';
  };

  const attending = activeDetail?.customer ?? null;
  const recentVisits = activeDetail?.visits.slice(0, 3) ?? [];
  const seenProducts = [...new Map(recentVisits.flatMap((v) => v.products).map((p) => [p.id, p])).values()].slice(0, 6);

  return (
    <div className="flex flex-col gap-6 pb-24 lg:pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Customers</h1>
          <p className="mt-1.5 text-sm text-muted sm:text-[15px]">Dealers and visitors saved from every visit.</p>
        </div>
        <Link href={`/customers/new${nextQuery}`} className={cn(buttonVariants(), 'shrink-0')}>
          <UserPlus /> New visit
        </Link>
      </div>

      {activeCustomer ? (
        <section aria-label="Currently attending" className="rounded-card border border-primary/35 bg-surface p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="micro text-primary">Currently attending</p>
              <h2 className="mt-1 font-display text-2xl font-bold tracking-[-0.03em] text-ink break-words">
                {activeCustomer.business_name || activeCustomer.full_name}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted tabular-nums">
                {activeCustomer.business_name ? <span>{activeCustomer.full_name}</span> : null}
                {attending?.mobile_number ? (
                  <span className="inline-flex items-center gap-1">
                    <Phone className="size-3.5" aria-hidden /> {attending.mobile_number}
                  </span>
                ) : null}
                {attending?.whatsapp_number && attending.whatsapp_number !== attending.mobile_number ? (
                  <span className="inline-flex items-center gap-1">
                    <MessageCircle className="size-3.5" aria-hidden /> WhatsApp {attending.whatsapp_number}
                  </span>
                ) : null}
                {attending ? (
                  <span>
                    {attending.visit_count} {attending.visit_count === 1 ? 'visit' : 'visits'}
                  </span>
                ) : null}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <SegmentBadge segment={activeCustomer.segment as Segment} />
                <HealthBadge status={activeCustomer.gst_health_status} />
              </div>
            </div>
            <EndCustomerVisitButton customerName={activeCustomer.business_name || activeCustomer.full_name} />
          </div>

          {recentVisits.length || seenProducts.length ? (
            <div className="mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
              {recentVisits.length ? (
                <div>
                  <p className="micro mb-2 text-muted">Past visits</p>
                  <ul className="flex flex-col gap-1.5 text-xs text-ink-2">
                    {recentVisits.map((v) => (
                      <li key={v.id} className="flex flex-wrap items-baseline justify-between gap-2 tabular-nums">
                        <span className="font-medium text-ink">{fmtDate(v.visited_at)}</span>
                        <span className="text-muted">
                          {v.brand_presented ? SESSION_BRAND_LABEL[v.brand_presented as SessionBrand] ?? v.brand_presented : 'Visit'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {seenProducts.length ? (
                <div>
                  <p className="micro mb-2 text-muted">Interested products</p>
                  <div className="flex flex-wrap gap-1.5">
                    {seenProducts.map((p) => (
                      <Link key={p.id} href={`/products/${p.id}`} className="rounded-full bg-tint px-3 py-1 text-xs font-medium text-ink transition-colors hover:bg-soft">
                        {p.name}
                      </Link>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line pt-4">
            <Link href="/catalogue" className={buttonVariants()}>
              Open catalogue
            </Link>
            <Link href={`/customers/${activeCustomer.customerId}`} className={buttonVariants({ variant: 'outline' })}>
              Open profile
            </Link>
            {ordersPlacement !== 'bar' ? (
              <Link href="/orders" className={buttonVariants({ variant: 'outline' })}>
                Their orders
              </Link>
            ) : null}
            {!showDirectory ? (
              <Link href="/customers?browse=1" className="ml-auto inline-flex min-h-11 items-center text-sm font-medium text-ink-2 underline-offset-4 hover:text-ink hover:underline">
                Browse all customers
              </Link>
            ) : null}
          </div>
        </section>
      ) : null}

      {showDirectory ? (
        <>
          <form action="/customers" role="search" className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <input
              name="q"
              defaultValue={q}
              autoFocus={finding}
              placeholder="Name, business, mobile or GSTIN"
              aria-label="Search customers"
              autoComplete="off"
              className="h-12 w-full rounded-full border border-field bg-surface pr-4 pl-11 text-[15px] text-ink shadow-[inset_0_1px_2px_color-mix(in_srgb,var(--shadow-tint)_4%,transparent)] transition-[border-color,box-shadow] duration-200 placeholder:text-muted hover:border-ink/30 focus-visible:border-primary focus-visible:shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_14%,transparent)] focus-visible:outline-none"
            />
            {sp.segment ? <input type="hidden" name="segment" value={sp.segment} /> : null}
            {sp.health ? <input type="hidden" name="health" value={sp.health} /> : null}
            {sp.browse ? <input type="hidden" name="browse" value={sp.browse} /> : null}
            {finding ? <input type="hidden" name="find" value="1" /> : null}
            {next ? <input type="hidden" name="next" value={next} /> : null}
            {incomplete ? <input type="hidden" name="incomplete" value="1" /> : null}
          </form>

          <div className="flex flex-col gap-2.5">
            <div className="-mx-4 flex gap-2 overflow-x-auto px-4 py-0.5 no-scrollbar md:mx-0 md:flex-wrap md:overflow-visible md:px-0" aria-label="Customer type">
              <Link
                href={href({ segment: undefined })}
                aria-current={!sp.segment ? 'true' : undefined}
                className={cn(chip, !sp.segment ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink-2 hover:bg-tint hover:text-ink')}
              >
                All types
              </Link>
              <Link
                href={href({ incomplete: incomplete ? undefined : '1' })}
                aria-current={incomplete ? 'true' : undefined}
                className={cn(chip, incomplete ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink-2 hover:bg-tint hover:text-ink')}
              >
                Incomplete
              </Link>
              {SEGMENTS.map((s) => (
                <Link
                  key={s}
                  href={href({ segment: s })}
                  aria-current={sp.segment === s ? 'true' : undefined}
                  className={cn(chip, sp.segment === s ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink-2 hover:bg-tint hover:text-ink')}
                >
                  {SEGMENT_LABEL[s]}
                </Link>
              ))}
            </div>
            <div className="-mx-4 flex gap-2 overflow-x-auto px-4 py-0.5 no-scrollbar md:mx-0 md:flex-wrap md:overflow-visible md:px-0" aria-label="GST health">
              <Link
                href={href({ health: undefined })}
                aria-current={!sp.health ? 'true' : undefined}
                className={cn(chip, !sp.health ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink-2 hover:bg-tint hover:text-ink')}
              >
                Any GST health
              </Link>
              {HEALTHS.map((h) => (
                <Link
                  key={h}
                  href={href({ health: h })}
                  aria-current={sp.health === h ? 'true' : undefined}
                  className={cn(chip, sp.health === h ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink-2 hover:bg-tint hover:text-ink')}
                >
                  {HEALTH_LABEL[h]}
                </Link>
              ))}
            </div>
          </div>

          {rows.length === 0 ? (
            q ? (
              <EmptyState
                icon={<SearchX />}
                title={`No customer found for “${q}”.`}
                actions={
                  <>
                    <Link href={`/customers/new?quick=1${next ? `&next=${encodeURIComponent(next)}` : ''}`} className={buttonVariants()}>
                      <Zap aria-hidden /> Quick capture (30 sec)
                    </Link>
                    <Link href={`/customers/new${nextQuery}`} className={buttonVariants({ variant: 'outline' })}>
                      <UserPlus aria-hidden /> New customer
                    </Link>
                    <Link href={href({ q: undefined })} className={buttonVariants({ variant: 'ghost' })}>
                      Clear search
                    </Link>
                  </>
                }
              >
                Search by name, business, 10-digit mobile or GSTIN. Spaces, +91 and lower case are fine.
              </EmptyState>
            ) : incomplete ? (
              <EmptyState icon={<CheckCircle2 />} title="Every quick capture is complete" actions={<Link href={href({ incomplete: undefined })} className={buttonVariants({ variant: 'outline' })}>Show all customers</Link>}>
                Expo leads saved with Quick capture appear here until their profile is finished.
              </EmptyState>
            ) : sp.segment || sp.health ? (
              <EmptyState icon={<SearchX />} title="No customer has these filters" actions={<Link href={href({ segment: undefined, health: undefined })} className={buttonVariants()}>Clear filters</Link>}>
                Try one filter at a time.
              </EmptyState>
            ) : (
              <EmptyState
                icon={<UsersRound />}
                title="No customers saved yet"
                actions={
                  <Link href={`/customers/new${nextQuery}`} className={buttonVariants()}>
                    <UserPlus aria-hidden /> Start the first visit
                  </Link>
                }
              >
                Every visitor you attend is saved here, with their visits and orders.
              </EmptyState>
            )
          ) : (
            <LedgerPanel
              label="Customers"
              groups={groupByMonth(rows, (c) => c.last_visited_at)}
              rowKey={(c) => c.id}
              renderRow={(c) => (
                <Link href={`/customers/${c.id}${nextQuery}`} className={cn(ledgerRow, 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 md:grid-cols-[minmax(0,1fr)_14rem_6.5rem]')}>
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-bold text-ink">{c.business_name || c.full_name}</p>
                    <p className="truncate text-xs text-muted tabular-nums">
                      {c.business_name ? `${c.full_name}, ` : ''}
                      {c.mobile_number}
                    </p>
                  </div>
                  <div className="text-right md:order-last">
                    <p className="text-[15px] font-semibold text-ink tabular-nums">
                      {c.visit_count} <span className="text-xs font-medium text-muted">{c.visit_count === 1 ? 'visit' : 'visits'}</span>
                    </p>
                    <p className="text-xs text-muted tabular-nums">{lastSeen(c.last_visited_at)}</p>
                  </div>
                  <div className="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-1 md:col-span-1 md:flex-col md:items-start md:gap-1">
                    <span className="text-xs font-medium text-ink-2">{SEGMENT_SHORT[c.segment]}</span>
                    {c.gstin ? <HealthDot status={c.gst_health_status} /> : null}
                  </div>
                </Link>
              )}
            />
          )}

          {hasMore ? (
            <Link href={href({ show: String(limit + PAGE) })} scroll={false} className={cn(buttonVariants({ variant: 'outline' }), 'self-center')}>
              Show more customers
            </Link>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
