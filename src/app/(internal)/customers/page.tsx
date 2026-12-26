import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { ArrowUpDown, Armchair, Plus, SearchX, UserPlus, UsersRound, Zap } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { CountPills, ListSearch, SORT_TRIGGER } from '@/components/list-tools';
import { EndCustomerVisitButton } from '@/components/attending-actions';
import { SegmentBadge } from '@/components/customer-badges';
import { ActionMenu } from '@/components/ui/action-menu';
import { buttonVariants } from '@/components/ui/button';
import { TabLinks } from '@/components/ui/tab-links';
import { requirePermission } from '@/lib/auth/session';
import { canWorkOrders, ownSalesScope } from '@/lib/auth/permissions';
import { getActiveCustomer } from '@/lib/customer-session';
import { countCustomerPills, countCustomers, CUSTOMER_SORTS, findReturningCustomer, listCustomerRows, openDraftIds, type CustomerSort } from '@/lib/customers';
import { gstinCompact, mobileDigits } from '@/lib/search-normalize';
import { getVisitLocks } from '@/lib/visit-lock';
import { formatDayRange, istDay, istDayEnd, istDayStart, monthStart, weekStart } from '@/lib/ist-date';
import { CUSTOMER_TYPES, formatMobile, SESSION_BRANDS } from '@/lib/customer-shared';
import { VisitLockNotice } from '@/components/visit-lock';
import { countOpenFollowups, loadFollowupBoard, nextFollowupDates } from '@/lib/followups';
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
type Search = { s?: string; tab?: string; /** The older address of the Follow-ups tab. */ date?: string; added?: string; type?: string; gst?: string; details?: string; town?: string; from?: string; to?: string; sort?: string; show?: string; find?: string; next?: string };

const ADDED = { today: 'today', week: 'this week', month: 'this month' } as const;
type Added = keyof typeof ADDED;

const isDate = (v: string | undefined): v is string => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)));
const oneOf = <T extends string>(v: string | undefined, list: readonly T[]): T | undefined => list.find((x) => x === v);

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
  const type = oneOf(sp.type, CUSTOMER_TYPES);
  const gst = type === 'retail' ? undefined : oneOf(sp.gst, ['added', 'missing'] as const);
  const details = oneOf(sp.details, ['complete', 'missing'] as const);
  const town = sp.town?.trim().slice(0, 40) || undefined;
  const sort = oneOf(sp.sort, Object.keys(CUSTOMER_SORTS) as CustomerSort[]) ?? 'newest';
  // Picked back to front, the range is put the right way round.
  const [from, to] = isDate(sp.from) && isDate(sp.to) && sp.from > sp.to ? [sp.to, sp.from] : [isDate(sp.from) ? sp.from : '', isDate(sp.to) ? sp.to : ''];

  const weekFrom = istDayStart(weekStart(today));
  const filters = {
    q,
    type,
    gst,
    town,
    complete: details === 'complete',
    incomplete: details === 'missing',
    addedSince: added ? (added === 'week' ? weekFrom : istDayStart(added === 'month' ? monthStart(today) : today)) : undefined,
    ...(from ? { since: istDayStart(from) } : {}),
    ...(to ? { until: istDayEnd(to) } : {}),
  };
  const canQuote = canWorkOrders(profile);

  const [{ rows, hasMore }, found, openFollowups, board, pills] = await Promise.all([
    followingUp ? { rows: [], hasMore: false } : listCustomerRows({ ...filters, sort, limit }),
    followingUp ? 0 : countCustomers(filters),
    countOpenFollowups(),
    followingUp ? loadFollowupBoard() : null,
    followingUp ? { total: 0, newThisWeek: 0, incomplete: 0 } : countCustomerPills(weekFrom),
  ]);
  const { total, newThisWeek, incomplete } = pills;

  const href = (patch: Partial<Search>) => {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries({ s: q ? '1' : undefined, added, type, gst, details, town, from, to, sort: sort === 'newest' ? undefined : sort, find: sp.find, next, ...patch })) if (v) query.set(k, String(v));
    const qs = query.toString();
    return qs ? `/customers?${qs}` : '/customers';
  };
  const NO_FILTERS: Partial<Search> = { added: undefined, type: undefined, gst: undefined, details: undefined, town: undefined, from: undefined, to: undefined };
  const filtered = Boolean(added || type || gst || details || town || from || to);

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
  if (sort !== 'newest') keep.sort = sort;
  if (next) keep.next = next;
  const range = from || to ? formatDayRange(from, to) : null;

  return (
    <div className="flex flex-col gap-4 pb-24 lg:pb-10">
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
              <span className="font-normal text-ink-2">Now with </span>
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

      <ListSearch action={searchCustomers} value={q} placeholder="Name, mobile or GSTIN" label="Search customers by name, mobile or GSTIN" autoFocus={finding} hidden={{ find: finding ? '1' : undefined, next }}>
        {followingUp ? null : (
          <CustomerFilterButton key={[type, gst, details, added, town, from, to].join('|')} values={{ type: type ?? '', gst: gst ?? '', details: details ?? '', added: added ?? '', town: town ?? '', from, to }} keep={keep} />
        )}
      </ListSearch>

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
          <CountPills
            label="Customers to show"
            items={[
              { key: 'all', label: 'All', count: total, href: href(NO_FILTERS), on: !filtered },
              { key: 'week', label: 'Added this week', count: newThisWeek, href: href({ ...NO_FILTERS, added: 'week' }), on: added === 'week' && !type && !gst && !details && !town && !range },
              ...(incomplete || details === 'missing'
                ? [{ key: 'incomplete', label: 'Incomplete profile', count: incomplete, href: href({ ...NO_FILTERS, details: 'missing' }), on: details === 'missing' && !type && !gst && !added && !town && !range }]
                : []),
            ]}
            end={
              rows.length > 1 ? (
                <ActionMenu
                  label={`Sort customers: ${CUSTOMER_SORTS[sort]}`}
                  trigger={{
                    className: SORT_TRIGGER,
                    content: (
                      <>
                        <ArrowUpDown className="size-5 sm:size-4" aria-hidden />
                        <span className="max-sm:sr-only">{CUSTOMER_SORTS[sort]}</span>
                      </>
                    ),
                  }}
                  items={(Object.keys(CUSTOMER_SORTS) as CustomerSort[]).map((k) => ({ key: k, label: CUSTOMER_SORTS[k], href: href({ sort: k === 'newest' ? undefined : k }), selected: k === sort, replace: true, scroll: false }))}
                />
              ) : null
            }
          />

          {rows.length ? (
            <section aria-label="Customer list" className="flex flex-col gap-3">
              {filtered || q ? (
                <div className="flex min-h-11 items-center justify-between gap-3">
                  <p role="status" className="min-w-0 text-sm break-words text-ink-2 tabular-nums">
                    {found} {found === 1 ? 'customer' : 'customers'}
                    {q ? ` for “${q}”` : ''}
                    {range ? `, visited ${range}` : ''}
                  </p>
                  <Link href={href({ ...NO_FILTERS, s: undefined })} replace scroll={false} className="inline-flex min-h-11 shrink-0 items-center text-sm font-semibold text-ink underline underline-offset-4">
                    Clear all
                  </Link>
                </div>
              ) : null}
              <ul className="grid gap-2.5 md:grid-cols-2 md:gap-3">
                {rows.map((c) => (
                  <li key={c.id} className="min-w-0">
                    <CustomerRow row={c} href={`/customers/${c.id}${nextQuery}`} lock={locks.get(c.id)} attending={inSession} next={next} followup={followupDates.get(c.id)} showSalesperson={!ownOnly} openDraft={openDrafts.get(c.id)} canQuote={canQuote} />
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
              title={added && !type && !gst && !details && !town && !range ? `No customers added ${ADDED[added]}` : 'No customers match these filters'}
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
                <Link href={`/customers/new${nextQuery}`} className={buttonVariants({ variant: 'outline' })}>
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
