import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { ArrowUpDown, ClipboardList, Plus, Search, SearchX } from 'lucide-react';
import { ActionMenu } from '@/components/ui/action-menu';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/form';
import { MetricStrip } from '@/components/ui/metric-strip';
import { groupByMonth } from '@/components/ledger';
import { canAccess, ownSalesScope } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { getActiveCustomer } from '@/lib/customer-session';
import { nextFollowupDates } from '@/lib/followups';
import { formatDayRange, istDayEnd, istDayStart } from '@/lib/ist-date';
import { canOpen } from '@/lib/nav';
import { countOrders, listOrders, ORDER_GROUPS, ORDER_SORTS, type OrderSort } from '@/lib/orders';
import { readSearch } from '@/lib/search-cookie';
import { cn } from '@/lib/utils';
import { searchOrders } from './actions';
import { OrderCard } from './order-card';
import { OrderFilterButton } from './order-filters';

export const metadata: Metadata = { title: 'Quotations' };

const PAGE = 24;
const MAX_ROWS = 300;
type Search = { group?: string; s?: string; all?: string; from?: string; to?: string; sort?: string; show?: string };

const isDate = (v: string | undefined): v is string => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)));
/** The four on the page; the rest are in Filters. */
const PILLS = ['', 'draft', 'quotation', 'pi'] as const;

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Search> }) {
  const profile = await requirePermission('create_orders'); // everyone else is sent home
  const sp = await searchParams;
  const activeCustomer = await getActiveCustomer();
  const showAll = sp.all === '1';
  const scoped = activeCustomer && !showAll ? activeCustomer : null;
  // The term itself is never in the URL (it can be a mobile number): `?s=1` says to read it back from this person's cookie.
  const q = sp.s === '1' ? await readSearch('orders', profile.id) : undefined;
  const group = sp.group && ORDER_GROUPS[sp.group] ? sp.group : '';
  const sort = (Object.keys(ORDER_SORTS) as OrderSort[]).find((k) => k === sp.sort) ?? 'newest';
  const [from, to] = isDate(sp.from) && isDate(sp.to) && sp.from > sp.to ? [sp.to, sp.from] : [isDate(sp.from) ? sp.from : '', isDate(sp.to) ? sp.to : ''];
  const limit = Math.min(Math.max(Number(sp.show) || PAGE, PAGE), MAX_ROWS);

  const [found, counts] = await Promise.all([
    listOrders(
      { group, q, sort, limit: limit + 1, ...(from ? { since: istDayStart(from) } : {}), ...(to ? { until: istDayEnd(to) } : {}), ...(scoped ? { customerId: scoped.customerId } : {}) },
      { canViewDp: canAccess(profile, 'view_dp') },
    ),
    countOrders(scoped?.customerId),
  ]);
  const rows = found.slice(0, limit);
  const hasMore = found.length > limit;
  const customers = canOpen(profile, '/customers');
  const drafts = rows.filter((r) => r.status === 'DRAFT');
  const followups = customers && drafts.length ? await nextFollowupDates([...new Set(drafts.map((r) => r.customerId))]) : new Map<string, string>();

  const href = (patch: Partial<Search>) => {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries({ group, s: q ? '1' : undefined, all: showAll ? '1' : undefined, from, to, sort: sort === 'newest' ? undefined : sort, ...patch })) if (v) query.set(k, String(v));
    const qs = query.toString();
    return qs ? `/orders?${qs}` : '/orders';
  };
  const base = showAll ? '/orders?all=1' : '/orders';
  const filtered = Boolean(group || q || from || to);
  const range = from || to ? formatDayRange(from, to) : null;

  // A salesperson has no "all quotations": the other view is their own across every customer (048).
  const allLabel = ownSalesScope(profile) !== null ? 'My quotations' : 'All quotations';
  const activeName = activeCustomer ? activeCustomer.business_name || activeCustomer.full_name : '';
  const newHref = activeCustomer ? '/catalogue' : '/customers?find=1&next=/catalogue';
  const canStart = customers && canOpen(profile, '/catalogue');
  const keep: Record<string, string> = {};
  if (q) keep.s = '1';
  if (showAll) keep.all = '1';
  if (sort !== 'newest') keep.sort = sort;

  const months = sort === 'total' ? [{ key: 'all', label: '', rows }] : groupByMonth(rows, (r) => r.updatedAt);

  return (
    <div className="flex flex-col gap-5 pb-24 lg:pb-10">
      <div className="flex items-center justify-between gap-3">
        <h1 className="page-title min-w-0">Quotations</h1>
        {canStart ? (
          <Link href={newHref} className={cn(buttonVariants(), 'shrink-0 px-4')}>
            <Plus aria-hidden /> New quotation
          </Link>
        ) : null}
      </div>

      {activeCustomer ? (
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-card border border-line bg-surface py-1.5 pr-2 pl-4 text-sm">
          <p className="min-w-0 text-ink-2">
            Showing <span className="font-semibold text-ink">{scoped ? activeName : allLabel.toLowerCase()}</span>
          </p>
          <Link href={href({ all: scoped ? '1' : undefined })} className={cn(buttonVariants({ variant: 'ghost' }), 'max-w-full px-3')}>
            <span className="truncate">{scoped ? allLabel : `Only ${activeName}`}</span>
          </Link>
        </div>
      ) : null}

      <form action={searchOrders} role="search" className="relative">
        {group ? <input type="hidden" name="group" value={group} /> : null}
        {showAll ? <input type="hidden" name="all" value="1" /> : null}
        <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted" aria-hidden />
        <Input
          type="search"
          name="q"
          key={q ?? ''}
          defaultValue={q}
          enterKeyHint="search"
          autoComplete="off"
          placeholder={scoped ? 'Search by document number' : 'Search by customer, mobile or document number'}
          aria-label={scoped ? 'Search by document number' : 'Search by customer, mobile or document number'}
          className="h-12 rounded-full pr-3 pl-11 text-base max-sm:placeholder:text-[13px] [&:placeholder-shown::-webkit-search-cancel-button]:hidden"
        />
      </form>

      <MetricStrip
        label="Quotation totals"
        metrics={[
          { key: 'draft', label: 'Drafts', value: counts.draft, href: href({ group: 'draft' }) },
          { key: 'quotation', label: 'Quotations', value: counts.quotation, href: href({ group: 'quotation' }) },
          { key: 'pi', label: 'Proforma invoices', value: counts.pi, href: href({ group: 'pi' }) },
          { key: 'expiring', label: 'Expiring soon', value: counts.expiring, href: href({ group: 'expiring' }) },
        ]}
      />

      <div role="group" aria-label="Filter by status" className="grid grid-cols-6 gap-2 sm:flex">
        {PILLS.map((k) => (
          <Link
            key={k || 'all'}
            href={href({ group: k || undefined })}
            replace
            scroll={false}
            aria-current={group === k ? 'true' : undefined}
            className={cn(
              'press-sm inline-flex h-11 items-center justify-center rounded-full border px-3 text-sm font-medium whitespace-nowrap transition-colors sm:px-4',
              k === 'pi' ? 'col-span-3' : 'col-span-2',
              group === k ? 'border-primary bg-primary text-on-primary' : 'border-line-strong bg-surface text-ink hover:bg-tint',
            )}
          >
            {k ? ORDER_GROUPS[k].label : 'All'}
          </Link>
        ))}
        <OrderFilterButton key={[group, from, to].join('|')} className="col-span-3" values={{ group, from, to }} keep={keep} statuses={Object.entries(ORDER_GROUPS).map(([value, g]) => ({ value, label: g.label }))} />
      </div>

      {rows.length === 0 ? (
        filtered ? (
          <EmptyState
            icon={<SearchX />}
            title={q ? `No quotations match “${q}”.` : 'No quotations match these filters'}
            actions={
              <Link href={base} className={buttonVariants()}>
                Clear filters
              </Link>
            }
          />
        ) : (
          <EmptyState
            icon={<ClipboardList />}
            title={scoped ? `No quotations for ${activeName} yet` : 'No quotations yet'}
            actions={
              canStart ? (
                <Link href={newHref} className={buttonVariants({ variant: 'outline' })}>
                  {scoped ? 'Open catalogue' : 'Select a customer'}
                </Link>
              ) : null
            }
          >
            {scoped ? 'Add products from the catalogue to begin a draft.' : 'Drafts and issued quotations appear here.'}
          </EmptyState>
        )
      ) : (
        <div className="flex flex-col gap-6">
          {months.map((g, i) => (
            <section key={g.key} aria-label={g.label || 'Quotations'} className="flex flex-col gap-3">
              <div className="flex min-h-11 items-center justify-between gap-3">
                <h2 className="min-w-0 text-[15px] font-semibold text-ink">
                  {g.label || 'All dates'}
                  {i === 0 && range ? <span className="block text-[13px] font-normal text-muted">Updated {range}</span> : null}
                </h2>
                {i === 0 ? (
                  <ActionMenu
                    label="Sort quotations"
                    trigger={{
                      className: 'press-sm inline-flex h-11 items-center gap-1.5 rounded-full px-2 text-sm font-medium text-ink-2 hover:text-ink',
                      content: (
                        <>
                          <ArrowUpDown className="size-4" aria-hidden />
                          {ORDER_SORTS[sort]}
                        </>
                      ),
                    }}
                    items={(Object.keys(ORDER_SORTS) as OrderSort[]).map((k) => ({ key: k, label: ORDER_SORTS[k], href: href({ sort: k === 'newest' ? undefined : k }), selected: k === sort, replace: true, scroll: false }))}
                  />
                ) : null}
              </div>
              <ul className="grid gap-3 xl:grid-cols-2">
                {g.rows.map((r) => (
                  <li key={r.id} className="min-w-0">
                    <OrderCard row={r} followup={followups.get(r.customerId)} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {!hasMore ? null : limit < MAX_ROWS ? (
            <Link href={href({ show: String(limit + PAGE) })} scroll={false} className={cn(buttonVariants({ variant: 'outline' }), 'self-center')}>
              Show more quotations
            </Link>
          ) : (
            <p className="self-center text-center text-sm text-muted">Showing the first {MAX_ROWS}. Search or use Filters to find others.</p>
          )}
        </div>
      )}
    </div>
  );
}
