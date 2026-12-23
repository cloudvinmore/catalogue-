import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { ArrowUpDown, Armchair, Plus, Search, SearchX, UserPlus, UsersRound, Zap } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { EndCustomerVisitButton } from '@/components/attending-actions';
import { SegmentBadge } from '@/components/customer-badges';
import { ActionMenu } from '@/components/ui/action-menu';
import { buttonVariants } from '@/components/ui/button';
import { MetricStrip } from '@/components/ui/metric-strip';
import { TabLinks } from '@/components/ui/tab-links';
import { requirePermission } from '@/lib/auth/session';
import { canWorkOrders, ownSalesScope } from '@/lib/auth/permissions';
import { getActiveCustomer } from '@/lib/customer-session';
import { countCustomers, CUSTOMER_SORTS, findReturningCustomer, listCustomerRows, openDraftIds, type CustomerSort } from '@/lib/customers';
import { gstinCompact, mobileDigits } from '@/lib/search-normalize';
import { getVisitLocks } from '@/lib/visit-lock';
import { formatDayRange, istDay, istDayEnd, istDayStart, monthStart, weekStart } from '@/lib/ist-date';
import { formatMobile, SEGMENTS, SEGMENT_LABEL, SESSION_BRANDS } from '@/lib/customer-shared';
import { VisitLockNotice } from '@/components/visit-lock';
import { countOpenFollowups, loadFollowupBoard, nextFollowupDates } from '@/lib/followups';
import { countDraftOrders } from '@/lib/orders';
import { readSearch } from '@/lib/search-cookie';
import { cn, safeNextPath } from '@/lib/utils';
import { searchCustomers } from './actions';
import { AddWithMobileButton } from './add-with-mobile';
import { CustomerFilterButton } from './customer-filters';
import { CustomerRow } from './customer-row';
import { FollowupsTab } from './followups-tab';
import { QuickStartButton } from './quick-start-button';

export const metadata: Metadata = { title: 'Customers' };

const PAGE = 24;
const MAX_ROWS = 400;
type Search = { s?: string; tab?: string; /** The older address of the Follow-ups tab. */ date?: string; added?: string; segment?: string; gst?: string; profile?: string; town?: string; from?: string; to?: string; sort?: string; show?: string; find?: string; next?: string };

const ADDED = { today: 'Today', week: 'This week', month: 'This month' } as const;
type Added = keyof typeof ADDED;

const isDate = (v: string | undefined): v is string => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)));
const oneOf = <T extends string>(v: string | undefined, list: readonly T[]): T | undefined => list.find((x) => x === v);

const chip = 'press-sm inline-flex h-11 shrink-0 items-center rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors';
const chipOn = 'border-primary bg-primary text-on-primary';
const chipOff = 'border-line-strong bg-surface text-ink hover:bg-tint';

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Search> }) {
  const profile = await requirePermission('manage_customers'); // everyone else is redirected home, never shown a customer
  const sp = await searchParams;
  const limit = Math.min(Math.max(Number(sp.show) || PAGE, PAGE), MAX_ROWS);
  // The term itself is never in the URL (it can be a mobile number): `?s=1` says to read it back from this person's cookie.
  const q = sp.s === '1' ? await readSearch('customers', profile.id) : undefined;
  const activeCustomer = await getActiveCustomer();
  const finding = sp.find === '1';
  const next = safeNextPath(sp.next, '') || undefined; // the product that sent them here, carried to Attend
  const nextQuery = next ? `?next=${encodeURIComponent(next)}` : '';
  const today = istDay();
  const followingUp = (sp.tab === 'followups' || sp.date === 'followups') && !q; // a search looks across customers

  const added = oneOf(sp.added, Object.keys(ADDED) as Added[]);
  const segment = oneOf(sp.segment, SEGMENTS);
  const gst = oneOf(sp.gst, ['registered', 'unregistered']);
  const status = oneOf(sp.profile, ['complete', 'incomplete']);
  const town = sp.town?.trim().slice(0, 40) || undefined;
  const sort = oneOf(sp.sort, Object.keys(CUSTOMER_SORTS) as CustomerSort[]) ?? 'newest';
  // Picked back to front, the range is put the right way round.
  const [from, to] = isDate(sp.from) && isDate(sp.to) && sp.from > sp.to ? [sp.to, sp.from] : [isDate(sp.from) ? sp.from : '', isDate(sp.to) ? sp.to : ''];

  const weekFrom = istDayStart(weekStart(today));
  const filters = {
    q,
    segment,
    gst,
    town,
    complete: status === 'complete',
    incomplete: status === 'incomplete',
    addedSince: added ? (added === 'week' ? weekFrom : istDayStart(added === 'month' ? monthStart(today) : today)) : undefined,
    ...(from ? { since: istDayStart(from) } : {}),
    ...(to ? { until: istDayEnd(to) } : {}),
  };
  const canQuote = canWorkOrders(profile);

  const [{ rows, hasMore }, found, openFollowups, board, total, newThisWeek, incomplete, drafts] = await Promise.all([
    followingUp ? { rows: [], hasMore: false } : listCustomerRows({ ...filters, sort, limit }),
    followingUp ? 0 : countCustomers(filters),
    countOpenFollowups(),
    followingUp ? loadFollowupBoard() : null,
    followingUp ? 0 : countCustomers({}),
    followingUp ? 0 : countCustomers({ addedSince: weekFrom }),
    followingUp ? 0 : countCustomers({ incomplete: true }),
    followingUp || !canQuote ? null : countDraftOrders(),
  ]);

  const href = (patch: Partial<Search>) => {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries({ s: q ? '1' : undefined, added, segment, gst, profile: status, town, from, to, sort: sort === 'newest' ? undefined : sort, find: sp.find, next, ...patch })) if (v) query.set(k, String(v));
    const qs = query.toString();
    return qs ? `/customers?${qs}` : '/customers';
  };
  const NO_FILTERS: Partial<Search> = { added: undefined, segment: undefined, gst: undefined, profile: undefined, town: undefined, from: undefined, to: undefined };
  const filtered = Boolean(added || segment || gst || status || town || from || to);

  // A salesperson's list is their own (048). A whole mobile or GSTIN still finds a colleague's customer, as identity only.
  const ownOnly = ownSalesScope(profile) !== null;
  const exactMobile = q && /^[+()\d\s-]+$/.test(q) ? mobileDigits(q) : null;
  const exactGstin = q ? gstinCompact(q) : null;
  // One read each for everything listed: never one per row.
  const ids = rows.map((r) => r.id);
  const [locks, followupDates, openDrafts, lookedUp] = await Promise.all([
    getVisitLocks(ids),
    nextFollowupDates(ids),
    canQuote ? openDraftIds(ids) : new Map<string, string>(),
    ownOnly && (exactMobile || exactGstin) ? findReturningCustomer({ mobile: exactMobile ?? undefined, gstin: exactGstin ?? undefined }) : Promise.resolve(null),
  ]);
  const elsewhere = lookedUp && !lookedUp.own ? lookedUp : null;
  const inSession = activeCustomer ? { id: activeCustomer.customerId, name: activeCustomer.business_name || activeCustomer.full_name } : null;
  // What applying the Filters dialog must not drop.
  const keep: Record<string, string> = {};
  if (q) keep.s = '1';
  if (added) keep.added = added;
  if (sort !== 'newest') keep.sort = sort;
  if (next) keep.next = next;
  const range = from || to ? formatDayRange(from, to) : null;

  return (
    <div className="flex flex-col gap-5 pb-24 lg:pb-10">
      <div className="flex items-center justify-between gap-3">
        <h1 className="page-title min-w-0">Customers</h1>
        <Link href={`/customers/new${nextQuery}`} className={cn(buttonVariants(), 'shrink-0 px-4')}>
          <Plus aria-hidden /> Add customer
        </Link>
      </div>

      {inSession ? (
        <section aria-label="Attending now" className="flex items-center gap-2 rounded-full border border-primary/35 bg-surface py-1 pr-1 pl-4">
          <Link href={`/customers/${inSession.id}`} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-sm">
            <span className="size-2 shrink-0 rounded-full bg-ok" aria-hidden />
            <span className="min-w-0 truncate font-semibold text-ink">
              <span className="font-normal text-ink-2">Attending · </span>
              {inSession.name}
            </span>
          </Link>
          <Link href="/catalogue" aria-label="Open catalogue" className={cn(buttonVariants({ variant: 'outline' }), 'min-w-11 shrink-0 px-3 sm:px-4')}>
            <Armchair aria-hidden className="sm:hidden" />
            <span className="max-sm:sr-only">Open</span>
          </Link>
          <EndCustomerVisitButton label="Finish" customerName={inSession.name} />
        </section>
      ) : null}

      <form action={searchCustomers} role="search" className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted" aria-hidden />
        <input
          key={q ?? ''}
          name="q"
          type="search"
          enterKeyHint="search"
          defaultValue={q}
          autoFocus={finding}
          placeholder="Search by name, mobile or GSTIN"
          aria-label="Search customers by name, mobile or GSTIN"
          autoComplete="off"
          className="h-12 w-full rounded-full border border-field bg-surface pr-4 pl-12 text-base text-ink shadow-[inset_0_1px_2px_color-mix(in_srgb,var(--shadow-tint)_4%,transparent)] transition-[border-color,box-shadow] duration-200 placeholder:text-muted hover:border-ink/30 focus-visible:border-primary focus-visible:shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_14%,transparent)] focus-visible:outline-none"
        />
        {finding ? <input type="hidden" name="find" value="1" /> : null}
        {next ? <input type="hidden" name="next" value={next} /> : null}
      </form>

      <TabLinks
        label="Customers and follow-ups"
        current={followingUp ? 'followups' : 'customers'}
        items={[
          { key: 'customers', label: 'Customers', href: next ? `/customers?next=${encodeURIComponent(next)}` : '/customers' },
          { key: 'followups', label: 'Follow-ups', href: '/customers?tab=followups', count: openFollowups },
        ]}
      />

      {elsewhere ? (
        <section aria-label="Returning customer" className="flex flex-col gap-4 rounded-card border border-line-strong bg-surface p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[13px] text-muted">Returning customer, matched by {elsewhere.matchedBy === 'gstin' ? 'GSTIN' : 'mobile number'}</p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <h2 className="min-w-0 text-lg font-semibold break-words text-ink">{elsewhere.business_name || elsewhere.full_name}</h2>
                <SegmentBadge segment={elsewhere.segment} short />
              </div>
              <p className="mt-0.5 text-sm text-muted tabular-nums">
                {elsewhere.business_name ? `${elsewhere.full_name} · ` : ''}
                {formatMobile(elsewhere.mobile_number)}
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
          {elsewhere.lock ? <VisitLockNotice lock={elsewhere.lock} /> : <p className="text-sm text-muted">Attend them to continue. Earlier records remain with their salesperson.</p>}
        </section>
      ) : null}

      {board ? (
        <FollowupsTab items={board.items} counts={board.counts} recent={board.recent} viewerId={profile.id} />
      ) : (
        <>
          <MetricStrip
            label="Customer totals"
            metrics={[
              { key: 'total', label: 'Total customers', value: total, href: '/customers' },
              { key: 'new', label: 'New this week', value: newThisWeek, href: '/customers?added=week' },
              { key: 'incomplete', label: 'Incomplete profiles', value: incomplete, href: '/customers?profile=incomplete' },
              ...(canQuote ? [{ key: 'drafts', label: 'Open drafts', value: drafts, href: '/orders?status=draft&all=1' }] : []),
            ]}
          />

          <div className="grid grid-cols-[1fr_auto] items-center gap-2 sm:grid-cols-[auto_1fr_auto] sm:gap-3">
            <p id="added-label" className="text-sm font-medium text-ink-2">
              Added
            </p>
            <CustomerFilterButton
              key={[segment, gst, status, town, from, to].join('|')}
              values={{ segment: segment ?? '', gst: gst ?? '', profile: status ?? '', town: town ?? '', from, to }}
              keep={keep}
              types={SEGMENTS.map((s) => ({ value: s, label: SEGMENT_LABEL[s] }))}
            />
            <div role="group" aria-labelledby="added-label" className="col-span-2 grid grid-cols-[auto_auto_auto_1fr] gap-2 sm:col-span-1 sm:col-start-2 sm:row-start-1 sm:flex">
              {(Object.keys(ADDED) as Added[]).map((k) => (
                <Link key={k} href={href({ added: k })} replace scroll={false} aria-current={added === k ? 'true' : undefined} className={cn(chip, 'justify-center', added === k ? chipOn : chipOff)}>
                  {ADDED[k]}
                </Link>
              ))}
              <Link href={href({ added: undefined })} replace scroll={false} aria-current={!added ? 'true' : undefined} className={cn(chip, 'justify-center', !added ? chipOn : chipOff)}>
                All
              </Link>
            </div>
          </div>

          {rows.length ? (
            <section aria-label="Customer list" className="flex flex-col gap-3">
              <div className="flex min-h-11 items-center justify-between gap-3">
                <p className="min-w-0 text-[15px] font-semibold text-ink tabular-nums">
                  {found} {found === 1 ? 'customer' : 'customers'}
                  {range ? <span className="block text-[13px] font-normal text-muted">Visited {range}</span> : null}
                </p>
                <ActionMenu
                  label="Sort customers"
                  trigger={{
                    className: 'press-sm inline-flex h-11 items-center gap-1.5 rounded-full px-2 text-sm font-medium text-ink-2 hover:text-ink',
                    content: (
                      <>
                        <ArrowUpDown className="size-4" aria-hidden />
                        {CUSTOMER_SORTS[sort]}
                      </>
                    ),
                  }}
                  items={(Object.keys(CUSTOMER_SORTS) as CustomerSort[]).map((k) => ({ key: k, label: CUSTOMER_SORTS[k], href: href({ sort: k === 'newest' ? undefined : k }), selected: k === sort, replace: true, scroll: false }))}
                />
              </div>
              <ul className="grid gap-3 xl:grid-cols-2">
                {rows.map((c) => (
                  <li key={c.id} className="min-w-0">
                    <CustomerRow row={c} href={`/customers/${c.id}${nextQuery}`} lock={locks.get(c.id)} attending={inSession} next={next} followup={followupDates.get(c.id)} openDraft={openDrafts.get(c.id)} canQuote={canQuote} />
                  </li>
                ))}
              </ul>
            </section>
          ) : elsewhere ? null : q && exactMobile ? (
            <EmptyState
              icon={<SearchX />}
              title="No customer found with this number"
              actions={
                <>
                  <AddWithMobileButton mobile={exactMobile} next={next} />
                  <Link href={href({ s: undefined })} className={buttonVariants({ variant: 'ghost' })}>
                    Clear search
                  </Link>
                </>
              }
            >
              It will be carried to the new form.
            </EmptyState>
          ) : q ? (
            <EmptyState
              icon={<SearchX />}
              title={`No customer found for “${q}”.`}
              actions={
                <>
                  <Link href={`/customers/new?quick=1${next ? `&next=${encodeURIComponent(next)}` : ''}`} className={buttonVariants()}>
                    <Zap aria-hidden /> Quick entry
                  </Link>
                  {filtered ? (
                    <Link href={href(NO_FILTERS)} className={buttonVariants({ variant: 'outline' })}>
                      Search all customers
                    </Link>
                  ) : null}
                  <Link href={href({ s: undefined })} className={buttonVariants({ variant: 'ghost' })}>
                    Clear search
                  </Link>
                </>
              }
            >
              Search by name, business, 10-digit mobile or GSTIN. Spaces and +91 are accepted.
            </EmptyState>
          ) : filtered ? (
            <EmptyState
              icon={<UsersRound />}
              title={added && !segment && !gst && !status && !town && !range ? `No customers added ${ADDED[added].toLowerCase()}` : 'No customers match these filters'}
              actions={
                <Link href={href(NO_FILTERS)} className={buttonVariants({ variant: 'outline' })}>
                  Show all customers
                </Link>
              }
            />
          ) : (
            <EmptyState
              icon={<UsersRound />}
              title="No customers yet"
              actions={
                <Link href={`/customers/new${nextQuery}`} className={buttonVariants()}>
                  <UserPlus aria-hidden /> Add customer
                </Link>
              }
            />
          )}

          {!hasMore ? null : limit < MAX_ROWS ? (
            <Link href={href({ show: String(limit + PAGE) })} scroll={false} className={cn(buttonVariants({ variant: 'outline' }), 'self-center')}>
              Show more customers
            </Link>
          ) : (
            <p className="self-center text-center text-sm text-muted">Showing the first {MAX_ROWS}. Search or use Filters to find others.</p>
          )}
        </>
      )}
    </div>
  );
}
