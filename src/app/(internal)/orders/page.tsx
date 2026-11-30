import type { Metadata } from 'next';
import Link from 'next/link';
import { ClipboardList, Search } from 'lucide-react';
import { OrderStatusBadge } from '@/components/order-status-badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/form';
import { requirePermission } from '@/lib/auth/session';
import { formatRupees } from '@/lib/money';
import { listOrders, ORDER_GROUPS } from '@/lib/orders';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Orders' };

type Search = { group?: string; doc?: string; q?: string };

const when = (iso: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(iso));

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requirePermission(['create_orders', 'verify_stock']); // warehouse is sent home
  const sp = await searchParams;
  const group = sp.group && ORDER_GROUPS[sp.group] ? sp.group : '';
  const rows = await listOrders({ group, docType: sp.doc, q: sp.q });
  const href = (g: string) => {
    const p = new URLSearchParams();
    if (g) p.set('group', g);
    if (sp.doc) p.set('doc', sp.doc);
    if (sp.q) p.set('q', sp.q);
    const qs = p.toString();
    return qs ? `/orders?${qs}` : '/orders';
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] leading-tight font-semibold text-balance md:text-3xl">Orders</h1>
        </div>
        <Link href="/catalogue" className={buttonVariants({ variant: 'outline' })}>
          Add products
        </Link>
      </div>

      <nav aria-label="Order status" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:px-0">
        {[['', 'All'], ...Object.entries(ORDER_GROUPS).map(([k, v]) => [k, v.label])].map(([k, label]) => (
          <Link
            key={k || 'all'}
            href={href(k)}
            aria-current={group === k ? 'page' : undefined}
            className={cn('shrink-0 rounded-full border px-4 py-2 text-sm font-medium', group === k ? 'border-ink bg-ink text-white' : 'border-line bg-surface hover:border-ink')}
          >
            {label}
          </Link>
        ))}
      </nav>

      <form method="get" className="flex flex-wrap items-center gap-2">
        {group ? <input type="hidden" name="group" value={group} /> : null}
        <div className="relative min-w-0 flex-1 basis-56">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input name="q" defaultValue={sp.q} placeholder="Customer name, business or mobile…" aria-label="Search by customer" className="pl-10" />
        </div>
        <Select name="doc" defaultValue={sp.doc ?? ''} aria-label="Document type" className="w-auto min-w-40">
          <option value="">All documents</option>
          <option value="DRAFT">Drafts</option>
          <option value="QUOTATION">Quotations</option>
          <option value="PI">Proforma invoices</option>
        </Select>
        <Button type="submit" variant="outline">
          Filter
        </Button>
      </form>

      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-line-strong bg-surface p-10 text-center">
          <ClipboardList className="size-6 text-muted" aria-hidden />
          <p className="font-semibold">{group || sp.q || sp.doc ? 'No orders match.' : 'No orders yet.'}</p>
          <p className="text-sm text-muted">Start a customer visit, then use Add to draft on any product.</p>
        </div>
      ) : (
        <ul className="overflow-hidden rounded-2xl border border-line bg-surface">
          {rows.map((r) => (
            <li key={r.id} className="border-b border-line last:border-b-0">
              <Link href={`/orders/${r.id}`} className="flex flex-col gap-1.5 px-4 py-3.5 hover:bg-paper md:grid md:grid-cols-[9rem_minmax(0,1fr)_auto_7rem] md:items-center md:gap-4">
                <div className="flex items-baseline justify-between gap-3 md:block">
                  <p className="font-semibold tabular-nums">{r.docNumber ?? 'Draft'}</p>
                  <p className="font-semibold tabular-nums md:hidden">{formatRupees(r.grandTotal)}</p>
                </div>
                <div className="min-w-0">
                  <p className="truncate font-medium">{r.customerBusiness || r.customerName}</p>
                  <p className="truncate text-sm text-muted">
                    {r.customerBusiness ? `${r.customerName}, ` : ''}
                    {r.itemCount} {r.itemCount === 1 ? 'item' : 'items'}, updated {when(r.updatedAt)}
                  </p>
                </div>
                <div>
                  <OrderStatusBadge status={r.status} />
                </div>
                <p className="hidden text-right font-semibold tabular-nums md:block">{formatRupees(r.grandTotal)}</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
