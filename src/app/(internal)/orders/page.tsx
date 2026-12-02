import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, ClipboardList, MessageCircle, Phone, Search } from 'lucide-react';
import { HealthBadge, SegmentBadge } from '@/components/customer-badges';
import { OrderStatusBadge } from '@/components/order-status-badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/form';
import { canAccess } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { getActiveCustomer } from '@/lib/customer-session';
import { getCustomerDetail } from '@/lib/customers';
import { formatRupees } from '@/lib/money';
import { listOrders, ORDER_GROUPS } from '@/lib/orders';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Orders' };

type Search = { group?: string; doc?: string; q?: string; all?: string };

const when = (iso: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(iso));

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Search> }) {
  const profile = await requirePermission(['create_orders', 'verify_stock']); // warehouse is sent home
  const sp = await searchParams;
  const activeCustomer = await getActiveCustomer();
  const showAll = sp.all === '1';
  const isolated = Boolean(activeCustomer && !showAll);

  const group = sp.group && ORDER_GROUPS[sp.group] ? sp.group : '';
  const [rows, activeDetail] = await Promise.all([
    listOrders({
      group,
      docType: sp.doc,
      q: sp.q,
      ...(isolated && activeCustomer ? { customerId: activeCustomer.customerId } : {}),
    }),
    isolated && activeCustomer && canAccess(profile, 'manage_customers')
      ? getCustomerDetail(activeCustomer.customerId)
      : Promise.resolve(null),
  ]);

  const href = (g: string, override?: { all?: string }) => {
    const p = new URLSearchParams();
    if (g) p.set('group', g);
    if (sp.doc) p.set('doc', sp.doc);
    if (sp.q) p.set('q', sp.q);
    const allVal = override ? override.all : showAll ? '1' : undefined;
    if (allVal) p.set('all', allVal);
    const qs = p.toString();
    return qs ? `/orders?${qs}` : '/orders';
  };

  const activeName = activeCustomer ? activeCustomer.business_name || activeCustomer.full_name : '';
  const cust = activeDetail?.customer ?? null;
  const emptyCustomerOrders = Boolean(isolated && activeCustomer && rows.length === 0 && !group && !sp.doc && !sp.q);

  return (
    <div className="flex flex-col gap-6 pb-24 lg:pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Orders</h1>
          {isolated && activeCustomer ? (
            <p className="mt-1.5 text-sm text-muted">
              Showing orders for <span className="font-semibold text-ink">{activeName}</span>
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isolated ? (
            <Link href={href(group, { all: '1' })} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
              Show All Orders
            </Link>
          ) : activeCustomer ? (
            <Link href={href(group, { all: undefined })} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
              Filter to {activeName}
            </Link>
          ) : null}
          <Link href="/catalogue" className={buttonVariants({ variant: 'outline' })}>
            Add products
          </Link>
        </div>
      </div>

      {emptyCustomerOrders && activeCustomer ? (
        <section aria-label="Active customer orders empty state" className="overflow-hidden rounded-3xl border border-line bg-surface">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line p-5 sm:p-6">
            <div className="min-w-0">
              <p className="micro text-muted">Active customer</p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <h2 className="font-display text-2xl font-bold tracking-[-0.02em] text-ink break-words">{activeName}</h2>
                <SegmentBadge segment={activeCustomer.segment} />
                <HealthBadge status={activeCustomer.gst_health_status} />
              </div>
              {cust ? (
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted tabular-nums">
                  {cust.business_name ? <span>{cust.full_name}</span> : null}
                  <a href={`tel:+91${cust.mobile_number}`} className="inline-flex items-center gap-1.5 transition-colors hover:text-ink">
                    <Phone className="size-3.5" aria-hidden /> {cust.mobile_number}
                  </a>
                  <span className="inline-flex items-center gap-1.5">
                    <MessageCircle className="size-3.5" aria-hidden /> WhatsApp {cust.whatsapp_number ?? cust.mobile_number}
                  </span>
                </div>
              ) : (
                <p className="mt-1.5 text-sm text-muted">{activeCustomer.full_name}</p>
              )}
            </div>
            <Link href={`/customers/${activeCustomer.customerId}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              View profile
            </Link>
          </div>

          <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
            <ClipboardList className="size-6 text-muted" strokeWidth={1.5} aria-hidden />
            <p className="font-display text-2xl font-bold tracking-[-0.02em] text-ink">No drafts or PIs for {activeName} yet</p>
            <p className="max-w-md text-sm text-muted">
              Open the catalogue to present furniture and add items straight into {activeName}&apos;s draft.
            </p>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-2.5">
              <Link href="/catalogue" className={buttonVariants()}>
                Browse Catalogue to Add Items <ArrowRight className="size-4" aria-hidden />
              </Link>
              <Link href={href('', { all: '1' })} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
                Show All Orders
              </Link>
            </div>
          </div>
        </section>
      ) : (
        <>
          {isolated && activeCustomer ? (
            <section aria-label="Active customer" className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="micro text-muted">Active customer</p>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-ink">{activeName}</p>
                    <SegmentBadge segment={activeCustomer.segment} />
                    <HealthBadge status={activeCustomer.gst_health_status} />
                  </div>
                  {cust ? (
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted tabular-nums">
                      {cust.business_name ? <span>{cust.full_name}</span> : null}
                      <span className="inline-flex items-center gap-1">
                        <Phone className="size-3" aria-hidden /> {cust.mobile_number}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MessageCircle className="size-3" aria-hidden /> WhatsApp {cust.whatsapp_number ?? cust.mobile_number}
                      </span>
                    </div>
                  ) : null}
                </div>
                <Link href={`/customers/${activeCustomer.customerId}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                  View profile
                </Link>
              </div>
            </section>
          ) : null}

          <nav aria-label="Order status" className="-mx-4 overflow-x-auto px-4 no-scrollbar md:mx-0 md:px-0">
            <div className="flex w-max items-center gap-2">
              {[['', 'All'], ...Object.entries(ORDER_GROUPS).map(([k, v]) => [k, v.label])].map(([k, label]) => (
                <Link
                  key={k || 'all'}
                  href={href(k)}
                  aria-current={group === k ? 'page' : undefined}
                  className={cn(
                    'rounded-full border px-4 py-2 text-xs whitespace-nowrap transition-colors duration-200',
                    group === k
                      ? 'border-primary bg-primary font-semibold text-on-primary'
                      : 'border-line bg-surface font-medium text-ink-2 hover:bg-tint hover:text-ink',
                  )}
                >
                  {label}
                </Link>
              ))}
            </div>
          </nav>

          <form method="get" className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            {group ? <input type="hidden" name="group" value={group} /> : null}
            {showAll ? <input type="hidden" name="all" value="1" /> : null}
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input
                name="q"
                defaultValue={sp.q}
                placeholder={isolated ? 'Search QT / PI number…' : 'Customer name, business or mobile…'}
                aria-label={isolated ? 'Search by document number' : 'Search by customer'}
                className="rounded-full pl-11"
              />
            </div>
            <div className="flex items-center gap-2">
              <Select name="doc" defaultValue={sp.doc ?? ''} aria-label="Document type" className="flex-1 rounded-full sm:w-auto sm:min-w-44">
                <option value="">All documents</option>
                <option value="DRAFT">Drafts</option>
                <option value="QUOTATION">Quotations</option>
                <option value="PI">Proforma invoices</option>
              </Select>
              <Button type="submit" variant="outline" className="shrink-0">
                Filter
              </Button>
            </div>
          </form>

          {rows.length === 0 ? (
            isolated && activeCustomer ? (
              <div className="flex flex-col items-center gap-3 rounded-3xl border border-line bg-surface px-6 py-12 text-center">
                <ClipboardList className="size-6 text-muted" strokeWidth={1.5} aria-hidden />
                <p className="font-display text-2xl font-bold tracking-[-0.02em] text-ink">No matching orders for {activeName}</p>
                <p className="max-w-md text-sm text-muted">Clear the status or document filters above, or add items from the catalogue.</p>
                <div className="mt-2 flex flex-wrap items-center justify-center gap-2.5">
                  <Link href="/orders" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                    Clear filters
                  </Link>
                  <Link href="/catalogue" className={buttonVariants({ size: 'sm' })}>
                    Browse Catalogue <ArrowRight className="size-4" aria-hidden />
                  </Link>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2 rounded-3xl border border-line bg-surface px-6 py-14 text-center">
                <ClipboardList className="size-6 text-muted" strokeWidth={1.5} aria-hidden />
                <p className="mt-1 font-display text-2xl font-bold tracking-[-0.02em]">{group || sp.q || sp.doc ? 'No orders match.' : 'No orders yet.'}</p>
                <p className="text-sm text-muted">Start a customer visit, then use Add to draft on any product.</p>
              </div>
            )
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
              {rows.map((r) => (
                <li key={r.id}>
                  <Link href={`/orders/${r.id}`} className="flex flex-col gap-2 px-5 py-4 transition-colors hover:bg-tint/50 md:grid md:grid-cols-[10rem_minmax(0,1fr)_auto_8rem] md:items-center md:gap-4">
                    <div className="flex items-baseline justify-between gap-3 md:block">
                      <p className="font-semibold tracking-[0.02em] text-ink tabular-nums">{r.docNumber ?? 'Draft'}</p>
                      <p className="font-semibold text-ink tabular-nums md:hidden">{formatRupees(r.grandTotal)}</p>
                    </div>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-ink">{r.customerBusiness || r.customerName}</p>
                      <p className="mt-0.5 truncate text-sm text-muted tabular-nums">
                        {r.customerBusiness ? `${r.customerName}, ` : ''}
                        {r.itemCount} {r.itemCount === 1 ? 'item' : 'items'}, updated {when(r.updatedAt)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <OrderStatusBadge status={r.status} />
                      {r.deliveredAt ? (
                        <span className="inline-flex items-center rounded-full border border-ok/30 bg-ok/[0.08] px-2.5 py-0.5 text-xs font-medium text-ok whitespace-nowrap">
                          Delivered · {when(r.deliveredAt)}
                        </span>
                      ) : null}
                    </div>
                    <p className="hidden text-right text-[15px] font-semibold text-ink tabular-nums md:block">{formatRupees(r.grandTotal)}</p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
