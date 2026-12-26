import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { ArrowUpDown, ClipboardList, Plus, SearchX } from 'lucide-react';
import { NewQuotationButton } from '@/components/new-quotation-button';
import { ActionMenu } from '@/components/ui/action-menu';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { CountPills, ListSearch, SORT_TRIGGER } from '@/components/list-tools';
import { groupByMonth } from '@/components/ledger';
import { canAccess, ownSalesScope } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { getActiveCustomer } from '@/lib/customer-session';
import { nextFollowupDates } from '@/lib/followups';
import { formatDayRange, istDayEnd, istDayStart } from '@/lib/ist-date';
import { canOpen } from '@/lib/nav';
import { countOrders, listOrders, openDraftSummary, ORDER_GROUPS, ORDER_SORTS, type OrderCounts, type OrderSort } from '@/lib/orders';
import { readSearch } from '@/lib/search-cookie';
import { cn } from '@/lib/utils';
import { searchOrders } from './actions';
import { OrderCard } from './order-card';
import { OrderFilterButton } from './order-filters';

export const metadata: Metadata = { title: 'Quotations' };

const PAGE = 24;
const MAX_ROWS = 300;
type Search = { status?: string; /** The older name of `status`. */ group?: string; s?: string; all?: string; from?: string; to?: string; sort?: string; show?: string };

const isDate = (v: string | undefined): v is string => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)));
/** In the order a document moves through them; the last two only while they hold something. */
const PILLS = ['', 'draft', 'quotation', 'pi', 'expiring', 'cancelled'] as const;
const QUIET = new Set<string>(['expiring', 'cancelled']);

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Search> }) {
  const profile = await requirePermission('create_orders'); // everyone else is sent home
  const sp = await searchParams;
  const activeCustomer = await getActiveCustomer();
  const showAll = sp.all === '1';
  const scoped = activeCustomer && !showAll ? activeCustomer : null;
  // The term itself is never in the URL (it can be a mobile number): `?s=1` says to read it back from this person's cookie.
  const q = sp.s === '1' ? await readSearch('orders', profile.id) : undefined;
  const asked = sp.status ?? sp.group;
  const group = asked && ORDER_GROUPS[asked] ? asked : '';
  const sort = (Object.keys(ORDER_SORTS) as OrderSort[]).find((k) => k === sp.sort) ?? 'newest';
  const [from, to] = isDate(sp.from) && isDate(sp.to) && sp.from > sp.to ? [sp.to, sp.from] : [isDate(sp.from) ? sp.from : '', isDate(sp.to) ? sp.to : ''];
  const limit = Math.min(Math.max(Number(sp.show) || PAGE, PAGE), MAX_ROWS);

  const [found, counts, activeDraft] = await Promise.all([
    listOrders(
      { group, q, sort, limit: limit + 1, ...(from ? { since: istDayStart(from) } : {}), ...(to ? { until: istDayEnd(to) } : {}), ...(scoped ? { customerId: scoped.customerId } : {}) },
      { canViewDp: canAccess(profile, 'view_dp') },
    ),
    countOrders(scoped?.customerId),
    activeCustomer ? openDraftSummary(activeCustomer.customerId) : null,
  ]);
  const rows = found.slice(0, limit);
  const hasMore = found.length > limit;
  const customers = canOpen(profile, '/customers');
  const drafts = rows.filter((r) => r.status === 'DRAFT');
  const followups = customers && drafts.length ? await nextFollowupDates([...new Set(drafts.map((r) => r.customerId))]) : new Map<string, string>();

  const href = (patch: Partial<Search>) => {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries({ status: group, s: q ? '1' : undefined, all: showAll ? '1' : undefined, from, to, sort: sort === 'newest' ? undefined : sort, ...patch })) if (v) query.set(k, String(v));
    const qs = query.toString();
    return qs ? `/orders?${qs}` : '/orders';
  };
  const base = showAll ? '/orders?all=1' : '/orders';
  const filtered = Boolean(group || q || from || to);
  const range = from || to ? formatDayRange(from, to) : null;

  // A salesperson has no "all quotations": the other view is their own across every customer (048).
  const seesAll = ownSalesScope(profile) === null;
  const allLabel = seesAll ? 'All quotations' : 'My quotations';
  const activeName = activeCustomer ? activeCustomer.business_name || activeCustomer.full_name : '';
  const attending = activeCustomer ? { name: activeName, draft: activeDraft } : null;
  const canStart = customers && canOpen(profile, '/catalogue');
  const known = [counts.draft, counts.quotation, counts.pi, counts.cancelled];
  const total = known.some((n) => n === null) ? null : known.reduce<number>((sum, n) => sum + (n ?? 0), 0);
  const keep: Record<string, string> = {};
  if (group) keep.status = group;
  if (q) keep.s = '1';
  if (showAll) keep.all = '1';
  if (sort !== 'newest') keep.sort = sort;

  const months = sort === 'total' ? [{ key: 'all', label: '', rows }] : groupByMonth(rows, (r) => r.updatedAt);

  return (
    <div className="flex flex-col gap-4 pb-24 lg:pb-10">
      <div className="flex items-center justify-between gap-3">
        <h1 className="page-title min-w-0">Quotations</h1>
        {canStart ? (
          <NewQuotationButton attending={attending} className={cn(buttonVariants(), 'shrink-0 px-4')}>
            <Plus aria-hidden /> New quotation
          </NewQuotationButton>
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

      <ListSearch
        action={searchOrders}
        value={q}
        placeholder={scoped ? 'Quotation number' : 'Customer, mobile or number'}
        label={scoped ? 'Search by quotation number' : 'Search by customer, mobile or quotation number'}
        hidden={{ status: group || undefined, all: showAll ? '1' : undefined }}
      >
        <OrderFilterButton key={[from, to].join('|')} values={{ from, to }} keep={keep} />
      </ListSearch>

      <CountPills
        label="Quotations to show"
        items={PILLS.filter((k) => !QUIET.has(k) || counts[k as keyof OrderCounts] || group === k).map((k) => ({
          key: k || 'all',
          label: k ? ORDER_GROUPS[k].label : 'All',
          count: k ? counts[k as keyof OrderCounts] : total,
          href: href({ status: k || undefined }),
          on: group === k,
        }))}
        end={
          rows.length > 1 ? (
            <ActionMenu
              label={`Sort quotations: ${ORDER_SORTS[sort]}`}
              trigger={{
                className: SORT_TRIGGER,
                content: (
                  <>
                    <ArrowUpDown className="size-5 sm:size-4" aria-hidden />
                    <span className="max-sm:sr-only">{ORDER_SORTS[sort]}</span>
                  </>
                ),
              }}
              items={(Object.keys(ORDER_SORTS) as OrderSort[]).map((k) => ({ key: k, label: ORDER_SORTS[k], href: href({ sort: k === 'newest' ? undefined : k }), selected: k === sort, replace: true, scroll: false }))}
            />
          ) : null
        }
      />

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
                <NewQuotationButton attending={attending} className={buttonVariants({ variant: 'outline' })}>
                  {scoped ? 'Open catalogue' : 'New quotation'}
                </NewQuotationButton>
              ) : null
            }
          >
            {scoped ? 'Add products from the catalogue to begin a draft.' : 'Drafts and sent quotations appear here.'}
          </EmptyState>
        )
      ) : (
        <div className="flex flex-col gap-6">
          {months.map((g, i) => (
            <section key={g.key} aria-label={g.label || 'Quotations'} className="flex flex-col gap-3">
              <h2 className="text-[15px] font-semibold text-ink">
                {g.label || 'Highest total first'}
                {i === 0 && range ? <span className="block text-[13px] font-normal text-muted">Updated {range}</span> : null}
              </h2>
              <ul className="grid gap-2.5 md:grid-cols-2 md:gap-3">
                {g.rows.map((r) => (
                  <li key={r.id} className="min-w-0">
                    <OrderCard row={r} followup={followups.get(r.customerId)} showMaker={seesAll} />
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
