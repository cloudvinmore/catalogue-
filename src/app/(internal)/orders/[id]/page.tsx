import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { notFound } from 'next/navigation';
import { PageBackLink } from '@/components/page-back-link';
import { ProductQrPrint, type QrPrintItem } from '@/components/product-qr-print';
import { OrderStatusBadge } from '@/components/order-status-badge';
import { SegmentBadge } from '@/components/customer-badges';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { UUID_RE } from '@/lib/api-utils';
import { canAccess } from '@/lib/auth/permissions';
import { canOpen } from '@/lib/nav';
import { requirePermission } from '@/lib/auth/session';
import { getActiveCustomer } from '@/lib/customer-session';
import { formatMobile, takesGstin } from '@/lib/customer-shared';
import { formatDay, istDay } from '@/lib/ist-date';
import { formatINR } from '@/lib/money';
import { getOrderSettings, loadOrder, loadPriceDrift } from '@/lib/orders';
import { isLockedStatus, nextSteps, usesVerifiedQty, validityState, type OrderView } from '@/lib/orders-shared';
import { labelFor, loadProductLabels } from '@/lib/qr/label-info';
import { EditableLines, ReadOnlyLines } from './order-lines';
import { AddProduct } from './add-product';
import { DocActions, DraftBar, DraftMenu, GstToggle, NotesField, OldStockCheck } from './order-actions';
import { PriceDriftBanner } from './price-drift';
import { ShareButtons } from './share-buttons';
import { OrderSummary } from '@/components/orders/order-summary';

export const metadata: Metadata = { title: 'Quotation' };

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const profile = await requirePermission('create_orders'); // everyone else is sent home before anything is read
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const [order, activeCustomer] = await Promise.all([loadOrder(id, { thumbs: true }), getActiveCustomer()]);
  if (!order) notFound();

  const steps = nextSteps(order.status);
  const lockedPi = order.docType === 'PI' && isLockedStatus(order.status);
  const [settings, labelInfo, drift] = await Promise.all([
    order.docType === 'PI' && steps.hasPdf ? getOrderSettings() : null,
    lockedPi ? loadProductLabels(order.items.map((i) => i.sku)) : new Map(),
    loadPriceDrift(order, canAccess(profile, 'view_dp')), // earlier PIs return nothing: they keep their own prices
  ]);
  const missingCompany = settings ? [!settings.company.gstin && 'GSTIN', !settings.company.address && 'address', !settings.bank.accountNumber && 'bank details'].filter(Boolean).join(', ') : '';
  const c = order.customer;
  const kind = order.docType === 'PI' ? 'PI' : 'QUOTATION';
  const title = order.docNumber ?? (order.status === 'CANCELLED' ? 'Cancelled draft' : 'Draft quotation');

  const activeName = activeCustomer ? activeCustomer.business_name || activeCustomer.full_name : null;
  const mismatch = Boolean(activeCustomer && activeCustomer.customerId !== c.id);

  // Optional product QR stickers on an earlier PI. Built from the price-free views, field by field:
  // only brand, name, colour and SKU reach the client component, never a price or the customer.
  const qrItems: QrPrintItem[] = lockedPi
    ? order.items.map((i) => ({ key: i.id, label: labelFor(i.sku, labelInfo, { name: i.name, color: i.color }), orderQty: i.verifiedQty ?? i.requestedQty }))
    : [];

  const validity = order.validUntil ? validityState(order.validUntil) : null;

  return (
    <div className="flex flex-col gap-6 pb-24 lg:pb-10">
      {mismatch && activeName ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-accent/35 bg-accent/[0.08] px-4 py-3 text-sm">
          <p className="text-ink">
            Your current customer is <span className="font-semibold">{activeName}</span>. This document belongs to{' '}
            <span className="font-semibold">{c.business || c.name}</span>.
          </p>
          <Link href="/orders" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            Back to {activeName}&apos;s quotations
          </Link>
        </div>
      ) : null}

      <header className="flex flex-col gap-2.5">
        <PageBackLink href="/orders" label="Quotations" className="mb-0" />
        <div className="flex flex-wrap items-center gap-3">
          <h1 className={cn('min-w-0 break-words', order.status === 'DRAFT' ? 'page-title' : 'page-title figures-title')}>{title}</h1>
          {order.status === 'DRAFT' ? (
            <span className="ml-auto">
              <DraftMenu orderId={order.id} customer={c.business || c.name} />
            </span>
          ) : (
            <OrderStatusBadge status={order.status} />
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted">
          {canOpen(profile, '/customers') ? (
            <Link href={`/customers/${c.id}`} className="hit-44 font-semibold text-ink underline-offset-4 hover:text-primary hover:underline">
              {c.business || c.name}
            </Link>
          ) : (
            <span className="font-semibold text-ink">{c.business || c.name}</span>
          )}
          <SegmentBadge segment={c.segment} short />
          {order.madeBy ? (
            <span>
              {order.status === 'DRAFT' ? 'Prepared by' : 'Quoted by'} {order.madeBy}
            </span>
          ) : null}
          {order.validUntil ? (
            <span className={cn('tabular-nums', validity === 'expired' ? 'font-medium text-danger' : validity === 'soon' ? 'font-medium text-gold-ink' : 'text-ink-2')}>
              {validity === 'expired' ? 'Expired on' : 'Valid until'} {formatDay(istDay(new Date(order.validUntil)))}
            </span>
          ) : null}
          {order.revisionOfId ? (
            <Link href={`/orders/${order.revisionOfId}`} className="tabular-nums underline-offset-4 hover:text-ink hover:underline">
              Revision of {order.revisionOfNumber ?? 'an earlier document'}
            </Link>
          ) : null}
        </div>
      </header>

      <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] lg:gap-8">
        <div className="flex min-w-0 flex-col gap-5">
          {drift.length ? <PriceDriftBanner orderId={order.id} drift={drift} status={order.status} canUpdate /> : null}
          {order.status === 'DRAFT' ? (
            <>
              <EditableLines orderId={order.id} items={order.items} gstInclusive={order.totals.gstInclusive} />
              <AddProduct customerId={c.id} name={c.business || c.name} attendingName={mismatch ? (activeName ?? undefined) : undefined} attending={activeCustomer?.customerId === c.id} />
            </>
          ) : (
            <>
              <ReadOnlyLines items={order.items} showRequested={usesVerifiedQty(order.status)} gstInclusive={order.totals.gstInclusive} />
              {steps.canReopen ? <OldStockCheck orderId={order.id} /> : null}
              {order.status === 'CANCELLED' ? <p className="rounded-card border border-line bg-tint/50 p-5 text-sm text-muted">This quotation has been cancelled.</p> : null}
            </>
          )}
        </div>

        {/* Sticky makes it a layer of its own: it stands over the page watermark, so the summary carries the mark behind its figures. */}
        <aside className="flex min-w-0 flex-col gap-5 md:sticky md:top-24 md:z-[2]">
          <OrderSummary order={order} place={!steps.canEdit} className="md:staff-wm-panel" />
          {order.status === 'DRAFT' ? (
            <DraftBar orderId={order.id} total={formatINR(order.totals.grandTotal)} hasItems={order.items.length > 0} stuckLines={order.items.filter((l) => l.unavailable || l.outOfStock).length} />
          ) : null}
          {/* Right under the total: getting the document to the customer is what comes next. */}
          {steps.hasPdf && order.docNumber ? (
            <section className="flex flex-col gap-2.5" aria-label={kind === 'PI' ? 'Proforma invoice' : 'Quotation'}>
              <ShareButtons orderId={order.id} version={`${order.updatedAt}|${order.notes ?? ''}`} docNumber={order.docNumber} kind={kind} customerName={c.name} whatsapp={c.whatsapp ?? c.mobile} total={order.totals.grandTotal} balance={kind === 'PI' ? order.advance.balance : undefined} />
              <p className="text-[13px] text-muted">{kind === 'PI' ? 'Read only.' : 'Subject to stock availability.'}</p>
              {missingCompany ? (
                <p role="status" className="rounded-panel border border-accent/30 bg-accent/[0.08] p-3.5 text-sm leading-relaxed text-accent-strong">
                  The PDF does not yet show the company {missingCompany}.{' '}
                  {profile.role === 'super_admin' ? (
                    <Link href="/account#company" className="font-semibold underline underline-offset-4">
                      Complete Settings
                    </Link>
                  ) : (
                    'Ask the owner to complete Settings.'
                  )}
                </p>
              ) : null}
              {qrItems.length ? (
                <div className="flex flex-wrap items-center gap-3">
                  <ProductQrPrint items={qrItems} fileStem={order.docNumber} />
                  <p className="text-[13px] text-muted">Optional labels for cartons and products.</p>
                </div>
              ) : null}
            </section>
          ) : null}
          <CustomerCard order={order} />
          {steps.canEdit || steps.canEditNotes || order.notes ? (
            <div className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 lg:p-6">
              {steps.canEdit ? <GstToggle orderId={order.id} gstType={order.gstType} gstin={c.gstin} addGstinHref={canOpen(profile, '/customers') && takesGstin(c.segment) ? `/customers/${c.id}?edit=1` : undefined} /> : null}
              {steps.canEditNotes ? (
                <NotesField orderId={order.id} notes={order.notes} />
              ) : order.notes ? (
                <section aria-labelledby="notes-title">
                  <h2 id="notes-title" className="text-lg leading-tight font-semibold">
                    Notes
                  </h2>
                  <p className="mt-1.5 text-sm whitespace-pre-line break-words text-ink-2">{order.notes}</p>
                </section>
              ) : null}
            </div>
          ) : null}
          {steps.hasPdf && order.docNumber && (steps.canRevise || steps.canCancel) ? <DocActions orderId={order.id} canRevise={steps.canRevise} canCancel={steps.canCancel} /> : null}
        </aside>
      </div>
    </div>
  );
}

function CustomerCard({ order }: { order: OrderView }) {
  const c = order.customer;
  return (
    <section className="rounded-card border border-line bg-surface p-4 text-[15px] lg:p-6" aria-labelledby="cust-title">
      <h2 id="cust-title" className="mb-3 text-lg leading-tight font-semibold">
        Customer
      </h2>
      <p className="font-semibold text-ink">{c.business || c.name}</p>
      {c.business ? <p className="mt-0.5 text-muted">{c.name}</p> : null}
      <p className="mt-1 text-muted tabular-nums">{formatMobile(c.mobile)}</p>
      {c.gstin ? <p className="mt-1.5 text-[13px] tracking-[0.04em] text-muted tabular-nums break-all">{c.gstin}</p> : null}
      {c.billing ? <p className="mt-2.5 leading-relaxed text-ink-2 break-words">{c.billing}</p> : null}
    </section>
  );
}
