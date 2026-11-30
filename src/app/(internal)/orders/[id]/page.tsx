import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { OrderStatusBadge } from '@/components/order-status-badge';
import { SegmentBadge } from '@/components/customer-badges';
import { UUID_RE } from '@/lib/api-utils';
import { requirePermission } from '@/lib/auth/session';
import { isB2B } from '@/lib/customer-shared';
import { formatRupees } from '@/lib/money';
import { getOrderSettings, loadOrder } from '@/lib/orders';
import { nextSteps, usesVerifiedQty, type OrderView } from '@/lib/orders-shared';
import { isPaymentMockMode } from '@/lib/payments/adapter';
import { cn } from '@/lib/utils';
import { EditableLines, ReadOnlyLines } from './order-lines';
import { DocActions, DraftActions, GstToggle, NotesField, StockCheckPanel, StockVerifiedPanel } from './order-actions';
import { PaymentsPanel } from './payments-panel';
import { ShareButtons } from './share-buttons';

export const metadata: Metadata = { title: 'Order' };

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const profile = await requirePermission(['create_orders', 'verify_stock']); // warehouse is sent home before anything is read
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const order = await loadOrder(id);
  if (!order) notFound();

  const steps = nextSteps(order.status);
  const settings = order.docType === 'PI' && steps.hasPdf ? await getOrderSettings() : null;
  const missingCompany = settings ? [!settings.company.gstin && 'GSTIN', !settings.company.address && 'address', !settings.bank.accountNumber && 'bank details'].filter(Boolean).join(', ') : '';
  const c = order.customer;
  const kind = order.docType === 'PI' ? 'PI' : 'QUOTATION';
  const b2b = isB2B(c.segment);
  const title = order.docNumber ?? (order.status === 'CANCELLED' ? 'Cancelled draft' : order.status === 'PENDING_STOCK_CHECK' || order.status === 'STOCK_VERIFIED' ? 'PI in progress' : 'Draft order');

  return (
    <div className="flex flex-col gap-6">
      <Link href="/orders" className="inline-flex items-center gap-1.5 self-start rounded-full py-1 pr-3 text-sm font-medium text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> Orders
      </Link>

      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-[26px] leading-tight font-semibold tabular-nums md:text-3xl">{title}</h1>
          {order.status !== 'DRAFT' ? <OrderStatusBadge status={order.status} /> : null}
        </div>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted">
          <Link href={`/customers/${c.id}`} className="font-medium text-ink underline-offset-4 hover:underline">
            {c.business || c.name}
          </Link>
          <SegmentBadge segment={c.segment} short />
          {order.revisionOfId ? (
            <Link href={`/orders/${order.revisionOfId}`} className="underline-offset-4 hover:underline">
              Revision of {order.revisionOfNumber ?? 'an earlier document'}
            </Link>
          ) : null}
        </p>
      </header>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="flex flex-col gap-6">
          {order.status === 'DRAFT' ? (
            <>
              <EditableLines orderId={order.id} items={order.items} />
              <DraftActions orderId={order.id} hasItems={order.items.length > 0} isB2B={b2b} />
            </>
          ) : order.status === 'PENDING_STOCK_CHECK' ? (
            <StockCheckPanel orderId={order.id} items={order.items} stockNotes={order.stockNotes} />
          ) : (
            <>
              <ReadOnlyLines items={order.items} showRequested={usesVerifiedQty(order.status)} />
              {order.status === 'STOCK_VERIFIED' ? (
                <StockVerifiedPanel orderId={order.id} verifiedBy={order.verifiedBy} verifiedAt={order.verifiedAt} stockNotes={order.stockNotes} />
              ) : null}
              {steps.hasPdf && order.docNumber ? (
                <section className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-4 md:p-5" aria-label="Document">
                  <div>
                    <h2 className="text-lg font-semibold">{kind === 'PI' ? 'Proforma invoice' : 'Quotation'}</h2>
                    <p className="text-sm text-muted">
                      {order.docNumber}
                      {kind === 'QUOTATION' ? ', subject to stock availability' : ', locked'}
                    </p>
                  </div>
                  {missingCompany ? (
                    <p role="status" className="rounded-xl border border-accent/40 bg-accent/10 p-3 text-sm text-accent-strong">
                      The PDF has no company {missingCompany} yet.{' '}
                      {profile.role === 'super_admin' ? (
                        <Link href="/admin/settings" className="font-semibold underline underline-offset-4">
                          Add them in Settings
                        </Link>
                      ) : (
                        'Ask the owner to add them in Settings.'
                      )}
                    </p>
                  ) : null}
                  <ShareButtons orderId={order.id} docNumber={order.docNumber} kind={kind} customerName={c.name} whatsapp={c.whatsapp ?? c.mobile} total={order.totals.grandTotal} balance={kind === 'PI' ? order.advance.balance : undefined} />
                  <DocActions orderId={order.id} kind={kind} canRevise={steps.canRevise} canCancel={steps.canCancel} />
                </section>
              ) : null}
              {order.status === 'CANCELLED' ? <p className="rounded-2xl border border-line bg-paper p-4 text-sm text-muted">This order was cancelled. It stays here for the record.</p> : null}
              {kind === 'PI' && order.docNumber && (steps.canCollect || order.status === 'FULLY_PAID') ? (
                <PaymentsPanel
                  orderId={order.id}
                  docNumber={order.docNumber}
                  status={order.status}
                  grandTotal={order.totals.grandTotal}
                  advance={order.advance}
                  payments={order.payments}
                  links={order.links}
                  customer={{ name: c.name, whatsapp: c.whatsapp, mobile: c.mobile }}
                  mockMode={isPaymentMockMode()}
                />
              ) : null}
            </>
          )}
        </div>

        <aside className="flex flex-col gap-4 lg:sticky lg:top-24">
          <Summary order={order} />
          <div className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-4">
            <GstToggle orderId={order.id} gstType={order.gstType} editable={steps.canEdit} gstin={c.gstin} />
            {order.status !== 'CANCELLED' ? <NotesField orderId={order.id} notes={order.notes} /> : null}
          </div>
          <CustomerCard order={order} />
        </aside>
      </div>
    </div>
  );
}

function Summary({ order }: { order: OrderView }) {
  const t = order.totals;
  const one = t.byRate.length === 1 ? t.byRate[0].rate : null;
  const rows: [string, string, boolean?][] = [
    ['Subtotal', formatRupees(t.subtotal)],
    ...(t.itemDiscountTotal > 0 ? ([['Item discounts', `- ${formatRupees(t.itemDiscountTotal)}`]] as [string, string][]) : []),
    ['Taxable value', formatRupees(t.taxable)],
    ...(order.gstType === 'INTRA_STATE'
      ? ([
          [one ? `CGST ${one / 2}%` : 'CGST', formatRupees(t.cgst)],
          [one ? `SGST ${one / 2}%` : 'SGST', formatRupees(t.sgst)],
        ] as [string, string][])
      : ([[one ? `IGST ${one}%` : 'IGST', formatRupees(t.igst)]] as [string, string][])),
  ];
  const showAdvance = order.advance.paid > 0;
  return (
    <section className="rounded-2xl border border-line bg-surface p-4" aria-labelledby="summary-title">
      <h2 id="summary-title" className="mb-3 text-base font-semibold">
        Summary
      </h2>
      <dl className="flex flex-col gap-2 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="text-muted">{k}</dt>
            <dd className="font-medium tabular-nums">{v}</dd>
          </div>
        ))}
        <div className="mt-1 flex justify-between gap-3 border-t border-line pt-3 text-base">
          <dt className="font-semibold">Grand total</dt>
          <dd className="font-semibold tabular-nums">{formatRupees(t.grandTotal)}</dd>
        </div>
        {showAdvance ? (
          <>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Advance paid</dt>
              <dd className="font-medium tabular-nums">{formatRupees(order.advance.paid)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Discount earned ({order.advance.rate}%)</dt>
              <dd className="font-medium tabular-nums">- {formatRupees(order.advance.discount)}</dd>
            </div>
            <div className={cn('flex justify-between gap-3 border-t border-line pt-3 text-base')}>
              <dt className="font-semibold">Balance payable</dt>
              <dd className="font-semibold tabular-nums">{formatRupees(order.advance.balance)}</dd>
            </div>
          </>
        ) : null}
      </dl>
    </section>
  );
}

function CustomerCard({ order }: { order: OrderView }) {
  const c = order.customer;
  return (
    <section className="rounded-2xl border border-line bg-surface p-4 text-sm" aria-labelledby="cust-title">
      <h2 id="cust-title" className="mb-2 text-base font-semibold">
        Customer
      </h2>
      <p className="font-medium">{c.business || c.name}</p>
      {c.business ? <p className="text-muted">{c.name}</p> : null}
      <p className="text-muted tabular-nums">{c.mobile}</p>
      {c.gstin ? <p className="mt-1 font-mono text-xs text-muted">{c.gstin}</p> : null}
      {c.billing ? <p className="mt-2 text-muted">{c.billing}</p> : null}
    </section>
  );
}
