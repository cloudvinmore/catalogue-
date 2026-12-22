import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { ClipboardList, Search, SearchX } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { canOpen } from '@/lib/nav';
import { OrderStatusBadge } from '@/components/order-status-badge';
import { buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { PillLinks } from '@/components/pill-links';
import { canAccess, ownSalesScope } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { getActiveCustomer } from '@/lib/customer-session';
import { formatRupees } from '@/lib/money';
import { readSearch } from '@/lib/search-cookie';
import { searchOrders } from './actions';
import { cn } from '@/lib/utils';
import { groupByMonth, LedgerPanel, ledgerRow } from '@/components/ledger';
import { listOrders, ORDER_GROUPS } from '@/lib/orders';

export const metadata: Metadata = { title: 'Quotations' };

type Search = { group?: string; s?: string; all?: string };

const when = (iso: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(iso));

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Search> }) {
  const profile = await requirePermission('create_orders'); // everyone else is sent home
  const sp = await searchParams;
  const activeCustomer = await getActiveCustomer();
  const showAll = sp.all === '1';
  const isolated = Boolean(activeCustomer && !showAll);
  // The term itself is never in the URL (it can be a mobile number): `?s=1` says to read it back from this person's cookie.
  const q = sp.s === '1' ? await readSearch('orders', profile.id) : undefined;

  const group = sp.group && ORDER_GROUPS[sp.group] ? sp.group : '';
  const rows = await listOrders({ group, q, ...(isolated && activeCustomer ? { customerId: activeCustomer.customerId } : {}) }, { canViewDp: canAccess(profile, 'view_dp') });

  const href = (g: string, override?: { all?: string }) => {
    const p = new URLSearchParams();
    if (g) p.set('group', g);
    if (q) p.set('s', '1');
    const allVal = override ? override.all : showAll ? '1' : undefined;
    if (allVal) p.set('all', allVal);
    const qs = p.toString();
    return qs ? `/orders?${qs}` : '/orders';
  };

  // A salesperson has no "all orders": the other view is their own orders across every customer (048).
  const ownOnly = ownSalesScope(profile) !== null;
  const allLabel = ownOnly ? 'My quotations' : 'Show all quotations';
  const activeName = activeCustomer ? activeCustomer.business_name || activeCustomer.full_name : '';
  const emptyCustomerOrders = Boolean(isolated && activeCustomer && rows.length === 0 && !group && !q);

  return (
    <div className="flex flex-col gap-6 pb-24 lg:pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Quotations</h1>
          {isolated && activeCustomer ? (
            <p className="mt-1.5 text-sm text-muted">
              Showing quotations for <span className="font-semibold text-ink">{activeName}</span>
            </p>
          ) : null}
        </div>
        {/* The empty state below carries its own "Open catalogue" and "Show all", so the header leaves them out then. */}
        {emptyCustomerOrders || !activeCustomer ? null : (
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            {ownOnly ? (
              <PillLinks
                label="Whose quotations"
                layoutId="orders-scope-pill"
                current={isolated ? 'customer' : 'mine'}
                items={[
                  { key: 'customer', label: activeName.length > 22 ? `${activeName.slice(0, 21).trimEnd()}…` : activeName, href: href(group, { all: undefined }) },
                  { key: 'mine', label: 'My quotations', href: href(group, { all: '1' }) },
                ]}
              />
            ) : isolated ? (
              <Link href={href(group, { all: '1' })} className={buttonVariants({ variant: 'ghost' })}>
                Show all quotations
              </Link>
            ) : (
              <Link href={href(group, { all: undefined })} className={buttonVariants({ variant: 'ghost' })}>
                Filter to {activeName}
              </Link>
            )}
          </div>
        )}
      </div>

      {emptyCustomerOrders && activeCustomer ? (
        <section aria-label={`No quotations for ${activeName}`} className="overflow-hidden rounded-panel border border-line bg-surface">
          <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
            <ClipboardList className="size-6 text-muted" strokeWidth={1.5} aria-hidden />
            <p className="font-display text-2xl font-bold tracking-[-0.02em] text-ink">No drafts or quotations for {activeName} yet</p>
            <p className="max-w-md text-sm text-muted">
              Open the catalogue to present furniture and add items straight into {activeName}&apos;s draft.
            </p>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-2.5">
              {canOpen(profile, '/catalogue') ? (
                <Link href="/catalogue" className={buttonVariants()}>
                  Open catalogue
                </Link>
              ) : null}
              <Link href={href('', { all: '1' })} className={buttonVariants({ variant: 'ghost' })}>
                {allLabel}
              </Link>
            </div>
          </div>
        </section>
      ) : (
        <>
          {/* One filter bar: status chips and search. The URL keeps group / all; the typed term goes by POST. */}
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <PillLinks
              label="Quotation status"
              layoutId="orders-status-pill"
              current={group}
              items={[{ key: '', label: 'All', href: href('') }, ...Object.entries(ORDER_GROUPS).map(([k, v]) => ({ key: k, label: v.label, href: href(k) }))]}
            />
            <form action={searchOrders} role="search" className="relative min-w-0 md:w-72 lg:w-96">
              {group ? <input type="hidden" name="group" value={group} /> : null}
              {showAll ? <input type="hidden" name="all" value="1" /> : null}
              <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input
                type="search"
                name="q"
                key={q ?? ''}
                defaultValue={q}
                enterKeyHint="search"
                placeholder={isolated ? 'Search QT / PI number…' : 'Customer, business or mobile…'}
                aria-label={isolated ? 'Search by document number' : 'Search by customer'}
                className="h-12 rounded-full pl-11"
              />
            </form>
          </div>

          {rows.length === 0 ? (
            isolated && activeCustomer ? (
              <div className="flex flex-col items-center gap-3 rounded-panel border border-line bg-surface px-6 py-12 text-center">
                <ClipboardList className="size-6 text-muted" strokeWidth={1.5} aria-hidden />
                <p className="font-display text-2xl font-bold tracking-[-0.02em] text-ink">No matching quotations for {activeName}</p>
                <p className="max-w-md text-sm text-muted">Clear the filters above, or add a product from the catalogue to start a draft.</p>
                <div className="mt-2 flex flex-wrap items-center justify-center gap-2.5">
                  <Link href="/orders" className={buttonVariants({ variant: 'outline' })}>
                    Clear filters
                  </Link>
                </div>
              </div>
            ) : (
              group || q ? (
                <EmptyState
                  icon={<SearchX />}
                  title={q ? `No quotations match “${q}”.` : 'No quotations with these filters'}
                  actions={
                    <Link href="/orders" className={buttonVariants()}>
                      Clear filters
                    </Link>
                  }
                >
                  Search by document number or the customer&apos;s name. Try one filter at a time.
                </EmptyState>
              ) : (
                <EmptyState
                  icon={<ClipboardList />}
                  title="No quotations yet"
                  actions={
                    canOpen(profile, '/customers/new') ? (
                      <Link href="/customers/new" className={buttonVariants()}>
                        Add customer
                      </Link>
                    ) : null
                  }
                >
                  {canOpen(profile, '/customers/new') ? (ownOnly ? 'Add a customer, then use Add to quote on any product. The drafts and quotations you create appear here.' : 'Add a customer, then use Add to quote on any product. Drafts and quotations appear here.') : 'Drafts and quotations appear here as soon as the sales team creates them.'}
                </EmptyState>
              )
            )
          ) : (
            <LedgerPanel
              label="Quotations"
              groups={groupByMonth(rows, (r) => r.updatedAt)}
              rowKey={(r) => r.id}
              renderRow={(r) => (
                <Link
                  href={`/orders/${r.id}`}
                  className={cn(ledgerRow, 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 md:grid-cols-[9rem_minmax(0,1fr)_10rem_8rem] md:items-center xl:grid-cols-[10rem_minmax(0,1fr)_11rem_9rem]')}
                >
                  <p className={cn('text-[15px] font-bold tracking-[0.01em] tabular-nums', r.docNumber ? 'text-ink' : 'text-ink-2')}>{r.docNumber ?? 'Draft'}</p>
                  <p className="text-right text-[15px] font-semibold text-ink tabular-nums md:order-last">{formatRupees(r.grandTotal)}</p>
                  <div className="col-span-2 min-w-0 md:col-span-1">
                    <p className="truncate text-sm font-semibold text-ink">{r.customerBusiness || r.customerName}</p>
                    <p className="truncate text-xs text-muted tabular-nums">
                      {r.customerBusiness ? `${r.customerName}, ` : ''}
                      {r.itemCount} {r.itemCount === 1 ? 'item' : 'items'}, updated {when(r.updatedAt)}
                    </p>
                  </div>
                  <div className="col-span-2 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 md:col-span-1 md:mt-0 md:flex-col md:items-start md:gap-1">
                    <OrderStatusBadge status={r.status} />
                    {r.outdatedPrices ? (
                      <span className="inline-flex items-center rounded-full border border-accent/30 bg-accent/[0.08] px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-accent-strong">
                        Outdated prices
                      </span>
                    ) : null}
                  </div>
                </Link>
              )}
            />
          )}
        </>
      )}
    </div>
  );
}
