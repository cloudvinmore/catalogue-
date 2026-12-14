import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { CheckCircle2, MessageCircle, Phone, Search, SearchX, UserPlus, UsersRound, Zap } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { EndCustomerVisitButton } from '@/components/attending-actions';
import { SegmentBadge } from '@/components/customer-badges';
import { groupByMonth, LedgerPanel, ledgerRow } from '@/components/ledger';
import { buttonVariants } from '@/components/ui/button';
import { requirePermission } from '@/lib/auth/session';
import { canWorkOrders } from '@/lib/auth/permissions';
import { navPlacement } from '@/lib/nav';
import { getActiveCustomer } from '@/lib/customer-session';
import { getCustomerDetail, listCustomers } from '@/lib/customers';
import { getVisitLocks } from '@/lib/visit-lock';
import { VisitLockPill } from '@/components/visit-lock';
import { SEGMENTS, SEGMENT_LABEL, SEGMENT_SHORT, SESSION_BRAND_LABEL, type Segment, type SessionBrand } from '@/lib/customer-shared';
import { readSearch } from '@/lib/search-cookie';
import { cn, safeNextPath } from '@/lib/utils';
import { searchCustomers } from './actions';

export const metadata: Metadata = { title: 'Customers' };

const PAGE = 40;
type Search = { s?: string; segment?: string; when?: string; from?: string; to?: string; show?: string; find?: string; next?: string; incomplete?: string };

const DAY_MS = 86_400_000;
const isDate = (v: string | undefined): v is string => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)));
const istMidnight = (date: string) => Date.parse(`${date}T00:00:00+05:30`);

/** The last-visit window asked for, in India's calendar days. "This week" starts on Monday; a range includes both ends. */
function visitWindow(sp: Search): { since?: string; until?: string } {
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  if (sp.when === 'today') return { since: new Date(istMidnight(today)).toISOString() };
  if (sp.when === 'week') {
    const sinceMonday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
    return { since: new Date(istMidnight(today) - sinceMonday * DAY_MS).toISOString() };
  }
  return {
    ...(isDate(sp.from) ? { since: new Date(istMidnight(sp.from)).toISOString() } : {}),
    ...(isDate(sp.to) ? { until: new Date(istMidnight(sp.to) + DAY_MS).toISOString() } : {}),
  };
}

const chipOn = 'border-primary bg-primary text-on-primary';
const chipOff = 'border-line bg-surface text-ink-2 hover:bg-tint hover:text-ink';
const chip = 'press hit-44 inline-flex h-10 shrink-0 items-center whitespace-nowrap rounded-full border px-4 text-[13.5px] font-medium';
const lastSeen = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Search> }) {
  const profile = await requirePermission('manage_customers'); // warehouse is redirected home, never shown a customer
  // "Their orders" only where the nav does not already offer Orders (bottom bar: never; sidebar only: until 1024px).
  const ordersPlacement = canWorkOrders(profile) ? navPlacement(profile, '/orders') : 'bar';
  const sp = await searchParams;
  const limit = Math.min(Math.max(Number(sp.show) || PAGE, PAGE), 400);
  // The term itself is never in the URL (it can be a mobile number): `?s=1` says to read it back from this person's cookie.
  const q = sp.s === '1' ? await readSearch('customers', profile.id) : undefined;
  const activeCustomer = await getActiveCustomer();
  const finding = sp.find === '1';
  const next = safeNextPath(sp.next, '') || undefined; // the product that sent them here, carried to "Start session"
  const nextQuery = next ? `?next=${encodeURIComponent(next)}` : '';
  const incomplete = sp.incomplete === '1';
  const visited = visitWindow(sp);
  const dated = Boolean(visited.since || visited.until);
  // Search first: nothing is listed until a search, a date or the incomplete queue asks for it.
  const showResults = Boolean(q || dated || incomplete);

  const [{ rows, hasMore }, activeDetail] = await Promise.all([
    showResults ? listCustomers({ q, segment: sp.segment, ...visited, incomplete, limit }) : Promise.resolve({ rows: [], hasMore: false }),
    activeCustomer ? getCustomerDetail(activeCustomer.customerId) : Promise.resolve(null),
  ]);

  const href = (patch: Partial<Search>) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries({ s: q ? '1' : undefined, segment: sp.segment, when: sp.when, from: sp.from, to: sp.to, find: sp.find, next: sp.next, incomplete: sp.incomplete, ...patch })) if (v) next.set(k, String(v));
    const qs = next.toString();
    return qs ? `/customers?${qs}` : '/customers';
  };

  const locks = await getVisitLocks(rows.map((r) => r.id));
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
          <UserPlus /> Add customer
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
          </div>
        </section>
      ) : null}

      <form action={searchCustomers} role="search" className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <input
          key={q ?? ''}
          name="q"
          type="search"
          enterKeyHint="search"
          defaultValue={q}
          autoFocus={finding}
          placeholder="Name, business, mobile or GSTIN"
          aria-label="Search customers"
          autoComplete="off"
          className="h-12 w-full rounded-full border border-field bg-surface pr-4 pl-11 text-[15px] text-ink shadow-[inset_0_1px_2px_color-mix(in_srgb,var(--shadow-tint)_4%,transparent)] transition-[border-color,box-shadow] duration-200 placeholder:text-muted hover:border-ink/30 focus-visible:border-primary focus-visible:shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_14%,transparent)] focus-visible:outline-none"
        />
        {sp.segment ? <input type="hidden" name="segment" value={sp.segment} /> : null}
        {sp.when ? <input type="hidden" name="when" value={sp.when} /> : null}
        {sp.from ? <input type="hidden" name="from" value={sp.from} /> : null}
        {sp.to ? <input type="hidden" name="to" value={sp.to} /> : null}
        {finding ? <input type="hidden" name="find" value="1" /> : null}
        {next ? <input type="hidden" name="next" value={next} /> : null}
        {incomplete ? <input type="hidden" name="incomplete" value="1" /> : null}
      </form>

      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Last visit">
          {(
            [
              { id: 'today', label: 'Today' },
              { id: 'week', label: 'This week' },
            ] as const
          ).map((o) => (
            <Link
              key={o.id}
              href={href({ when: sp.when === o.id ? undefined : o.id, from: undefined, to: undefined, show: undefined })}
              aria-current={sp.when === o.id ? 'true' : undefined}
              className={cn(chip, sp.when === o.id ? chipOn : chipOff)}
            >
              {o.label}
            </Link>
          ))}
          <Link
            href={href({ incomplete: incomplete ? undefined : '1', show: undefined })}
            aria-current={incomplete ? 'true' : undefined}
            className={cn(chip, incomplete ? chipOn : chipOff)}
          >
            Incomplete
          </Link>
        </div>

        <form action="/customers" key={`${sp.from ?? ''}:${sp.to ?? ''}`} aria-label="Last visit between two dates" className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2 sm:flex">
          {(['from', 'to'] as const).map((side) => (
            <label key={side} className="flex min-w-0 flex-col gap-1 text-xs font-medium text-muted">
              {side === 'from' ? 'From' : 'To'}
              <input
                type="date"
                name={side}
                defaultValue={isDate(sp[side]) ? sp[side] : undefined}
                className="h-11 w-full min-w-0 rounded-field border border-field bg-surface px-3 text-sm text-ink focus-visible:border-primary focus-visible:outline-none"
              />
            </label>
          ))}
          {q ? <input type="hidden" name="s" value="1" /> : null}
          {sp.segment ? <input type="hidden" name="segment" value={sp.segment} /> : null}
          {next ? <input type="hidden" name="next" value={next} /> : null}
          <button type="submit" className={cn(buttonVariants({ variant: 'outline' }), 'h-11')}>
            Show
          </button>
        </form>

        {showResults ? (
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 py-0.5 no-scrollbar md:mx-0 md:flex-wrap md:overflow-visible md:px-0" role="group" aria-label="Customer type">
            <Link href={href({ segment: undefined })} aria-current={!sp.segment ? 'true' : undefined} className={cn(chip, !sp.segment ? chipOn : chipOff)}>
              All types
            </Link>
            {SEGMENTS.map((s) => (
              <Link key={s} href={href({ segment: s })} aria-current={sp.segment === s ? 'true' : undefined} className={cn(chip, sp.segment === s ? chipOn : chipOff)}>
                {SEGMENT_LABEL[s]}
              </Link>
            ))}
          </div>
        ) : null}
      </div>

      {showResults ? (
        <>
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
                      <UserPlus aria-hidden /> Add customer
                    </Link>
                    <Link href={href({ s: undefined })} className={buttonVariants({ variant: 'ghost' })}>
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
            ) : (
              <EmptyState
                icon={<UsersRound />}
                title={sp.segment ? 'No customer has these filters' : 'No visits in these dates'}
                actions={
                  <Link href={sp.segment ? href({ segment: undefined }) : '/customers'} className={buttonVariants({ variant: 'outline' })}>
                    Clear filters
                  </Link>
                }
              >
                Try another date or search by name or mobile.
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
                    {locks.has(c.id) ? <VisitLockPill lock={locks.get(c.id)!} /> : null}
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
      ) : (
        <EmptyState icon={<Search />} title="Find a customer">
          Search by name, business, mobile or GSTIN, or pick the day they last visited.
        </EmptyState>
      )}
    </div>
  );
}
