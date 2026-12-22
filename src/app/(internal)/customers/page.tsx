import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { CheckCircle2, MessageCircle, Phone, Search, SearchX, UserPlus, UsersRound, Zap } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { EndCustomerVisitButton } from '@/components/attending-actions';
import { SegmentBadge } from '@/components/customer-badges';
import { groupByMonth, LedgerPanel } from '@/components/ledger';
import { buttonVariants } from '@/components/ui/button';
import { requirePermission } from '@/lib/auth/session';
import { canWorkOrders, ownSalesScope } from '@/lib/auth/permissions';
import { navPlacement } from '@/lib/nav';
import { getActiveCustomer } from '@/lib/customer-session';
import { countCustomers, findReturningCustomer, getCustomerDetail, listCustomerRows } from '@/lib/customers';
import { gstinCompact, mobileDigits } from '@/lib/search-normalize';
import { getVisitLocks } from '@/lib/visit-lock';
import { formatDay, formatDayLong, formatDayRange, istDay, istDayEnd, istDayStart, weekStart } from '@/lib/ist-date';
import { SEGMENTS, SEGMENT_LABEL, SESSION_BRANDS, SESSION_BRAND_LABEL, type Segment, type SessionBrand } from '@/lib/customer-shared';
import { VisitLockNotice } from '@/components/visit-lock';
import { AddWithMobileButton } from './add-with-mobile';
import { QuickStartButton } from './quick-start-button';
import { readSearch } from '@/lib/search-cookie';
import { cn, safeNextPath } from '@/lib/utils';
import { searchCustomers } from './actions';
import { CustomerRow } from './customer-row';
import { TodayFollowupsCard } from './today-followups';
import { countDueFollowups, listTodayFollowups } from '@/lib/followups';

export const metadata: Metadata = { title: 'Customers' };

const PAGE = 40;
const MAX_ROWS = 400;
type Search = { s?: string; segment?: string; date?: string; from?: string; to?: string; show?: string; find?: string; next?: string; incomplete?: string };
type View = 'followups' | 'today' | 'week' | 'all' | 'incomplete' | 'range';
type Days = { from: string; to: string };

const isDate = (v: string | undefined): v is string => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)));
/** The From and To days asked for ('' when open), put the right way round if picked back to front. */
function askedDays(sp: Search): Days {
  const from = isDate(sp.from) ? sp.from : '';
  const to = isDate(sp.to) ? sp.to : '';
  return from && to && from > to ? { from: to, to: from } : { from, to };
}

/**
 * Which list is on screen. With nothing asked for it is Today; a search with no date asked for looks across all customers.
 * From and To both set to today is Today again (the inputs arrive filled in, so Show can be pressed unchanged).
 */
function viewOf(sp: Search, searching: boolean, today: string): View {
  if (sp.date === 'followups' && !searching) return 'followups'; // a search looks across customers
  if (sp.incomplete === '1') return 'incomplete';
  if (sp.date === 'today' || sp.date === 'week' || sp.date === 'all') return sp.date;
  const { from, to } = askedDays(sp);
  if (from || to) return from === today && to === today ? 'today' : 'range';
  return searching ? 'all' : 'today';
}

/** The days a view covers, both ends included, as the From and To inputs show them. "This week" starts on Monday. */
function daysOf(view: View, sp: Search, today: string): Days {
  if (view === 'today') return { from: today, to: today };
  if (view === 'week') return { from: weekStart(today), to: today };
  return view === 'range' ? askedDays(sp) : { from: '', to: '' };
}

const visitWindow = ({ from, to }: Days) => ({ ...(from ? { since: istDayStart(from) } : {}), ...(to ? { until: istDayEnd(to) } : {}) });

const chipOn = 'border-primary bg-primary text-on-primary';
const chipOff = 'border-line bg-surface text-ink-2 hover:bg-tint hover:text-ink';
const chip = 'press hit-44 inline-flex h-10 shrink-0 items-center whitespace-nowrap rounded-full border px-3 text-[13.5px] font-medium tabular-nums sm:px-4';

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Search> }) {
  const profile = await requirePermission('manage_customers'); // warehouse is redirected home, never shown a customer
  // "Their orders" only where the nav does not already offer Orders (bottom bar: never; sidebar only: until 1024px).
  const ordersPlacement = canWorkOrders(profile) ? navPlacement(profile, '/orders') : 'bar';
  const sp = await searchParams;
  const limit = Math.min(Math.max(Number(sp.show) || PAGE, PAGE), MAX_ROWS);
  // The term itself is never in the URL (it can be a mobile number): `?s=1` says to read it back from this person's cookie.
  const q = sp.s === '1' ? await readSearch('customers', profile.id) : undefined;
  const activeCustomer = await getActiveCustomer();
  const finding = sp.find === '1';
  const next = safeNextPath(sp.next, '') || undefined; // the product that sent them here, carried to "Start session"
  const nextQuery = next ? `?next=${encodeURIComponent(next)}` : '';
  const today = istDay();
  const view = viewOf(sp, Boolean(q), today);
  const days = daysOf(view, sp, today);
  const spanned = view === 'week' || view === 'range';
  const incomplete = view === 'incomplete';
  const filters = { q, segment: sp.segment };

  const followingUp = view === 'followups';

  const [{ rows, hasMore }, todayCount, activeDetail, dueCount, followups] = await Promise.all([
    followingUp ? { rows: [], hasMore: false } : listCustomerRows({ ...filters, ...visitWindow(days), incomplete, limit }),
    countCustomers({ ...filters, ...visitWindow({ from: today, to: today }) }),
    activeCustomer ? getCustomerDetail(activeCustomer.customerId) : Promise.resolve(null),
    countDueFollowups(),
    followingUp ? listTodayFollowups() : null,
  ]);

  const href = (patch: Partial<Search>) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries({ s: q ? '1' : undefined, segment: sp.segment, date: sp.date, from: sp.from, to: sp.to, find: sp.find, next: sp.next, incomplete: sp.incomplete, ...patch })) if (v) next.set(k, String(v));
    const qs = next.toString();
    return qs ? `/customers?${qs}` : '/customers';
  };
  /** A date pill replaces whatever date, range or queue was on. */
  const viewHref = (patch: Partial<Search>) => href({ date: undefined, from: undefined, to: undefined, incomplete: undefined, show: undefined, ...patch });

  // A salesperson's list is their own (048). A whole mobile or GSTIN still finds a colleague's customer, as identity only.
  const ownOnly = ownSalesScope(profile) !== null;
  const exactMobile = q && /^[+()\d\s-]+$/.test(q) ? mobileDigits(q) : null;
  const exactGstin = q ? gstinCompact(q) : null;
  const [locks, lookedUp] = await Promise.all([
    getVisitLocks(rows.map((r) => r.id)),
    ownOnly && (exactMobile || exactGstin) ? findReturningCustomer({ mobile: exactMobile ?? undefined, gstin: exactGstin ?? undefined }) : Promise.resolve(null),
  ]);
  const elsewhere = lookedUp && !lookedUp.own ? lookedUp : null;
  const inSession = activeCustomer ? { id: activeCustomer.customerId, name: activeCustomer.business_name || activeCustomer.full_name } : null;
  const pills: { id: View; label: string; href: string }[] = [
    { id: 'followups', label: dueCount === null ? 'Follow-ups' : `Follow-ups (${dueCount})`, href: viewHref({ date: 'followups', segment: undefined, s: undefined }) },
    { id: 'today', label: `Today (${todayCount})`, href: viewHref({ date: 'today' }) },
    { id: 'week', label: 'This week', href: viewHref({ date: 'week' }) },
    { id: 'all', label: 'All', href: viewHref({ date: 'all' }) },
    { id: 'incomplete', label: 'Incomplete', href: viewHref({ incomplete: '1' }) },
  ];
  const attending = activeDetail?.customer ?? null;
  const recentVisits = activeDetail?.visits.slice(0, 3) ?? [];
  const seenProducts = [...new Map(recentVisits.flatMap((v) => v.products).map((p) => [p.id, p])).values()].slice(0, 6);

  return (
    <div className="flex flex-col gap-6 pb-24 lg:pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="page-title">Customers</h1>
        <Link href={`/customers/new${nextQuery}`} className={cn(buttonVariants(), 'shrink-0')}>
          <UserPlus /> Add customer
        </Link>
      </div>

      {followingUp ? null : (
      <section aria-label="Visit dates" className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 rounded-panel border border-line bg-surface p-4 sm:p-5">
        <div className="min-w-0">
          <p className="micro text-muted">{view === 'week' ? 'This week' : view === 'range' ? 'Showing' : view === 'all' ? (q ? 'Search results' : 'Showing') : view === 'incomplete' ? 'Showing' : 'Today'}</p>
          <p className="mt-1 font-display text-[28px] leading-tight font-semibold text-ink lining-nums tabular-nums sm:text-[34px]">
            {view === 'all' ? (q ? 'Across all customers' : 'All customers') : view === 'incomplete' ? 'Incomplete profiles' : spanned ? formatDayRange(days.from, days.to) : formatDayLong(today)}
          </p>
          {spanned ? <p className="mt-1 text-[13px] text-muted tabular-nums">Today: {formatDay(today)}</p> : null}
        </div>

        <form action="/customers" key={`${view}:${days.from}:${days.to}`} aria-label="Last visit between two dates" className="grid w-full grid-cols-2 items-end gap-2 sm:flex sm:w-auto">
          {(['from', 'to'] as const).map((side) => (
            <label key={side} className="flex min-w-0 flex-col gap-1 text-xs font-medium text-muted sm:w-40">
              {side === 'from' ? 'From' : 'To'}
              <input
                type="date"
                name={side}
                defaultValue={days[side]}
                className="h-11 w-full min-w-0 rounded-field border border-field bg-surface px-3 text-sm text-ink tabular-nums focus-visible:border-primary focus-visible:outline-none"
              />
            </label>
          ))}
          {q ? <input type="hidden" name="s" value="1" /> : null}
          {sp.segment ? <input type="hidden" name="segment" value={sp.segment} /> : null}
          {next ? <input type="hidden" name="next" value={next} /> : null}
          <button type="submit" className={cn(buttonVariants({ variant: 'outline' }), 'h-11', view !== 'range' && 'col-span-2')}>
            Apply
          </button>
          {view === 'range' ? (
            <Link href={viewHref({ date: 'today' })} className={cn(buttonVariants({ variant: 'ghost' }), 'h-11 px-3')}>
              Reset to today
            </Link>
          ) : null}
        </form>
      </section>
      )}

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
                        <span className="font-medium text-ink">{formatDay(istDay(new Date(v.visited_at)))}</span>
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
          placeholder={ownOnly ? 'Search your customers, or enter a 10-digit mobile number to find any returning customer' : 'Search by name, firm, mobile, or GSTIN…'}
          aria-label="Search customers"
          autoComplete="off"
          className="h-12 w-full rounded-full border border-field bg-surface pr-4 pl-11 text-[15px] text-ink shadow-[inset_0_1px_2px_color-mix(in_srgb,var(--shadow-tint)_4%,transparent)] transition-[border-color,box-shadow] duration-200 placeholder:text-muted hover:border-ink/30 focus-visible:border-primary focus-visible:shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_14%,transparent)] focus-visible:outline-none"
        />
        {sp.segment ? <input type="hidden" name="segment" value={sp.segment} /> : null}
        {finding ? <input type="hidden" name="find" value="1" /> : null}
        {next ? <input type="hidden" name="next" value={next} /> : null}
      </form>

      {ownOnly ? <p className="-mt-3 px-4 text-xs text-muted sm:hidden">Search your customers, or enter a 10-digit mobile number to find any returning customer.</p> : null}

      {elsewhere ? (
        <section aria-label="Returning customer" className="flex flex-col gap-4 rounded-card border border-line-strong bg-surface p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="micro text-muted">Returning customer, matched by {elsewhere.matchedBy === 'gstin' ? 'GSTIN' : 'mobile number'}</p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <h2 className="min-w-0 text-lg font-semibold break-words text-ink">{elsewhere.business_name || elsewhere.full_name}</h2>
                <SegmentBadge segment={elsewhere.segment} short />
              </div>
              <p className="mt-0.5 text-sm text-muted tabular-nums">
                {elsewhere.business_name ? `${elsewhere.full_name}, ` : ''}
                {elsewhere.mobile_number}
              </p>
            </div>
            {elsewhere.lock ? null : (
              <QuickStartButton
                customerId={elsewhere.id}
                name={elsewhere.business_name || elsewhere.full_name}
                attendingName={inSession?.name}
                next={next}
                brand={SESSION_BRANDS.find((b) => b === elsewhere.default_brand_view)}
              />
            )}
          </div>
          {elsewhere.lock ? <VisitLockNotice lock={elsewhere.lock} /> : <p className="text-sm text-muted">Start a new visit to attend them. Their earlier visits and quotations stay with the colleague who made them.</p>}
        </section>
      ) : null}

      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap gap-1.5 sm:gap-2" role="group" aria-label="Customer list">
          {pills.map((p) => (
            <Link key={p.id} href={p.href} aria-current={view === p.id ? 'true' : undefined} className={cn(chip, view === p.id ? chipOn : chipOff)}>
              {p.label}
            </Link>
          ))}
        </div>

        {!followingUp && (rows.length || sp.segment) ? (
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

      {followups ? (
        <TodayFollowupsCard initialItems={followups.due} upcomingCount={followups.upcomingCount} viewerId={profile.id} />
      ) : rows.length === 0 && elsewhere ? null : rows.length === 0 ? (
        q && exactMobile ? (
          <EmptyState
            icon={<SearchX />}
            title="No customer has this mobile number."
            actions={
              <>
                <AddWithMobileButton mobile={exactMobile} next={next} />
                <Link href={viewHref({ s: undefined })} className={buttonVariants({ variant: 'ghost' })}>
                  Clear search
                </Link>
              </>
            }
          >
            The number carries over to the new form.
          </EmptyState>
        ) : q ? (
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
                {view !== 'all' ? (
                  <Link href={viewHref({ date: 'all' })} className={buttonVariants({ variant: 'outline' })}>
                    Search all customers
                  </Link>
                ) : null}
                <Link href={viewHref({ s: undefined })} className={buttonVariants({ variant: 'ghost' })}>
                  Clear search
                </Link>
              </>
            }
          >
            Search by name, business, 10-digit mobile or GSTIN. Spaces, +91 and lower case are fine.
          </EmptyState>
        ) : sp.segment ? (
          <EmptyState
            icon={<UsersRound />}
            title="No customer has these filters"
            actions={
              <Link href={href({ segment: undefined })} className={buttonVariants({ variant: 'outline' })}>
                Show all types
              </Link>
            }
          />
        ) : incomplete ? (
          <EmptyState icon={<CheckCircle2 />} title="Every quick capture is complete" actions={<Link href={viewHref({ date: 'all' })} className={buttonVariants({ variant: 'outline' })}>Show all customers</Link>}>
            Expo leads saved with Quick capture appear here until their profile is finished.
          </EmptyState>
        ) : view === 'today' ? (
          <EmptyState
            icon={<UsersRound />}
            title="No customers logged today yet"
            actions={
              <Link href={`/customers/new${nextQuery}`} className={buttonVariants()}>
                <UserPlus aria-hidden /> Add customer
              </Link>
            }
          />
        ) : (
          <EmptyState icon={<UsersRound />} title={view === 'all' ? 'No customers yet' : 'No visits in these dates'} />
        )
      ) : (
        <LedgerPanel
          label="Customers"
          groups={view === 'today' ? [{ key: 'today', label: '', rows }] : groupByMonth(rows, (c) => c.last_visited_at)}
          rowKey={(c) => c.id}
          renderRow={(c) => <CustomerRow row={c} href={`/customers/${c.id}${nextQuery}`} lock={locks.get(c.id)} attending={inSession} next={next} />}
        />
      )}

      {!hasMore ? null : limit < MAX_ROWS ? (
        <Link href={href({ show: String(limit + PAGE) })} scroll={false} className={cn(buttonVariants({ variant: 'outline' }), 'self-center')}>
          Show more customers
        </Link>
      ) : (
        <p className="self-center text-center text-sm text-muted">Showing the first {MAX_ROWS}. Search or narrow the dates to find others.</p>
      )}
    </div>
  );
}
