import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, TriangleAlert, Truck } from 'lucide-react';
import { ClaimStatusBadge } from '@/components/claim-status-badge';
import { ProductQrPrint, type QrPrintItem } from '@/components/product-qr-print';
import { OrderStatusBadge } from '@/components/order-status-badge';
import { SegmentBadge } from '@/components/customer-badges';
import { buttonVariants } from '@/components/ui/button';
import { UUID_RE } from '@/lib/api-utils';
import { canAccess } from '@/lib/auth/permissions';
import { canOpen } from '@/lib/nav';
import { requirePermission } from '@/lib/auth/session';
import { getActiveCustomer } from '@/lib/customer-session';
import { isB2B } from '@/lib/customer-shared';
import { getDiscountCaps, loadDiscountApproval } from '@/lib/discounts';
import { approverFor, discountCapFor, discountGate, highestDiscountPct } from '@/lib/discounts-shared';
import { formatRupees } from '@/lib/money';
import { getOrderDespatchStatus, getOrderSettings, loadOrder, loadOrderClaims, loadPriceDrift } from '@/lib/orders';
import { DespatchStatusCard, SendToWarehouseCard } from './despatch-card';
import { isLockedStatus, nextSteps, usesVerifiedQty, DESPATCH_STATUS_LABEL, PRE_LOCK_STATUSES, type OrderClaimSummary, type OrderView } from '@/lib/orders-shared';
import { isPaymentMockMode } from '@/lib/payments/adapter';
import { labelFor, loadProductLabels } from '@/lib/qr/label-info';
import { cn } from '@/lib/utils';
import { CLAIM_TYPE_LABEL, type ClaimStatus, type ClaimType } from '@/lib/validation/claim';
import { DiscountApprovalCard } from './discount-approval';
import { EditableLines, ReadOnlyLines } from './order-lines';
import { DeliveryPanel, DocActions, DraftActions, GstToggle, NotesField, StockCheckPanel, StockVerifiedPanel } from './order-actions';
import { PaymentsPanel } from './payments-panel';
import { PriceDriftBanner } from './price-drift';
import { ShareButtons } from './share-buttons';
import { SettleValue } from '@/components/motion/settle-value';

export const metadata: Metadata = { title: 'Order' };

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const profile = await requirePermission(['create_orders', 'verify_stock', 'verify_payments']); // warehouse is sent home before anything is read
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const [order, orderClaims, activeCustomer] = await Promise.all([loadOrder(id), loadOrderClaims(id), getActiveCustomer()]);
  if (!order) notFound();

  const steps = nextSteps(order.status, order.deliveredAt);
  const canLogClaims = canAccess(profile, 'log_claims');
  const canCreate = canAccess(profile, 'create_orders');
  const canVerifyStock = canAccess(profile, 'verify_stock');
  const canVerifyPayments = canAccess(profile, 'verify_payments');
  const isOwner = profile.role === 'super_admin';
  const settings = order.docType === 'PI' && steps.hasPdf ? await getOrderSettings() : null;
  const missingCompany = settings ? [!settings.company.gstin && 'GSTIN', !settings.company.address && 'address', !settings.bank.accountNumber && 'bank details'].filter(Boolean).join(', ') : '';
  const c = order.customer;
  const kind = order.docType === 'PI' ? 'PI' : 'QUOTATION';
  const b2b = isB2B(c.segment);
  const title = order.docNumber ?? (order.status === 'CANCELLED' ? 'Cancelled draft' : order.status === 'PENDING_STOCK_CHECK' || order.status === 'STOCK_VERIFIED' ? 'PI in progress' : 'Draft order');

  const activeName = activeCustomer ? activeCustomer.business_name || activeCustomer.full_name : null;
  const mismatch = Boolean(activeCustomer && activeCustomer.customerId !== c.id);

  // Optional product QR stickers once a PI is locked (and for claimed items). Built from the price-free views, field by field:
  // only brand, name, colour and SKU reach the client component, never a price or the customer.
  const lockedPi = order.docType === 'PI' && isLockedStatus(order.status);
  const despatch = lockedPi ? await getOrderDespatchStatus(order.id) : null;
  const canSendToWarehouse = lockedPi && !despatch && (isOwner || (profile.role === 'manager' && (canCreate || canVerifyPayments)));
  const claimSkus = orderClaims.map((cl) => cl.skuScanned);
  const labelInfo = lockedPi || claimSkus.some(Boolean) ? await loadProductLabels([...(lockedPi ? order.items.map((i) => i.sku) : []), ...claimSkus]) : new Map();
  const qrItems: QrPrintItem[] = lockedPi
    ? order.items.map((i) => ({ key: i.id, label: labelFor(i.sku, labelInfo, { name: i.name, color: i.color }), orderQty: i.verifiedQty ?? i.requestedQty }))
    : [];
  const claimQr = new Map(
    orderClaims.filter((cl) => cl.skuScanned).map((cl) => [cl.id, [{ key: cl.id, label: labelFor(cl.skuScanned as string, labelInfo, { name: cl.productName }) }] as QrPrintItem[]]),
  );

  // Discount limit: only before the PI is locked, only for whoever can lock it. The database enforces it again.
  const [[caps, approval], drift] = await Promise.all([
    canCreate && PRE_LOCK_STATUSES.includes(order.status) ? Promise.all([getDiscountCaps(), loadDiscountApproval(id)]) : ([null, null] as const),
    loadPriceDrift(order, canAccess(profile, 'view_dp')), // locked PIs return nothing: they keep their own prices
  ]);
  const cap = caps ? discountCapFor(profile, caps) : null;
  const discountPct = highestDiscountPct(order.items);
  const gate = approval && cap !== null ? discountGate(discountPct, cap, approval) : null;
  const lockBlocked = gate?.state === 'needed' || gate?.state === 'pending';
  const discountCard =
    caps && cap !== null && gate && gate.state !== 'clear' ? (
      <DiscountApprovalCard orderId={order.id} gate={gate} pct={discountPct} cap={cap} approver={approverFor(discountPct, profile, caps)} />
    ) : null;

  return (
    <div className="flex flex-col gap-6 pb-24 lg:pb-10">
      <Link href="/orders" className="-my-1 inline-flex items-center gap-1.5 self-start rounded-full py-1 pr-3 text-[13px] font-semibold text-muted transition-colors hover:text-ink">
        <ArrowLeft className="size-4" /> Orders
      </Link>

      {mismatch && activeName ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-accent/35 bg-accent/[0.08] px-4 py-3 text-sm">
          <p className="text-ink">
            Currently attending <span className="font-semibold">{activeName}</span>. This document belongs to{' '}
            <span className="font-semibold">{c.business || c.name}</span>.
          </p>
          <Link href="/orders" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            Back to {activeName}&apos;s orders
          </Link>
        </div>
      ) : null}

      <header className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="page-title tabular-nums">{title}</h1>
          {order.status !== 'DRAFT' ? <OrderStatusBadge status={order.status} /> : null}
          {order.deliveredAt ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-ok/30 bg-ok/[0.08] px-3 py-1 text-xs font-semibold text-ok">
              <Truck className="size-3.5" aria-hidden />
              Delivered · {new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(order.deliveredAt))}
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted">
          {canOpen(profile, '/customers') ? (
            <Link href={`/customers/${c.id}`} className="font-semibold text-ink underline-offset-4 hover:text-primary hover:underline">
              {c.business || c.name}
            </Link>
          ) : (
            <span className="font-semibold text-ink">{c.business || c.name}</span>
          )}
          <SegmentBadge segment={c.segment} short />
          {order.revisionOfId ? (
            <Link href={`/orders/${order.revisionOfId}`} className="tabular-nums underline-offset-4 hover:text-ink hover:underline">
              Revision of {order.revisionOfNumber ?? 'an earlier document'}
            </Link>
          ) : null}
        </div>
      </header>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12 lg:gap-8">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-7 xl:col-span-8">
          {drift.length ? <PriceDriftBanner orderId={order.id} drift={drift} status={order.status} canUpdate={canCreate} /> : null}
          {order.status === 'DRAFT' ? (
            canCreate ? (
              <>
                <EditableLines orderId={order.id} items={order.items} />
                {discountCard}
                <DraftActions orderId={order.id} hasItems={order.items.length > 0} isB2B={b2b} />
              </>
            ) : (
              <ReadOnlyLines items={order.items} showRequested={false} />
            )
          ) : order.status === 'PENDING_STOCK_CHECK' ? (
            <>
              {canVerifyStock ? (
                <StockCheckPanel orderId={order.id} items={order.items} stockNotes={order.stockNotes} />
              ) : (
                <ReadOnlyLines items={order.items} showRequested={false} />
              )}
              {discountCard}
            </>
          ) : (
            <>
              <ReadOnlyLines items={order.items} showRequested={usesVerifiedQty(order.status)} />
              {discountCard}
              {order.status === 'STOCK_VERIFIED' && canCreate ? (
                <StockVerifiedPanel orderId={order.id} verifiedBy={order.verifiedBy} verifiedAt={order.verifiedAt} stockNotes={order.stockNotes} lockBlocked={lockBlocked} />
              ) : null}
              {steps.hasPdf && order.docNumber ? (
                <section className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 sm:p-6" aria-label="Document">
                  <div>
                    <h2 className="font-display text-[22px] leading-tight font-bold tracking-[-0.02em]">{kind === 'PI' ? 'Proforma invoice' : 'Quotation'}</h2>
                    <p className="mt-1 text-sm text-muted tabular-nums">
                      {order.docNumber}
                      {kind === 'QUOTATION' ? ', subject to stock availability' : ', locked'}
                    </p>
                  </div>
                  {missingCompany ? (
                    <p role="status" className="rounded-panel border border-accent/30 bg-accent/[0.08] p-3.5 text-sm leading-relaxed text-accent-strong">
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
                  {qrItems.length ? (
                    <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
                      <ProductQrPrint items={qrItems} fileStem={order.docNumber} />
                      <p className="text-xs text-muted">Optional, for boxes and items. The PI PDF stays as it is.</p>
                    </div>
                  ) : null}
                  <DocActions orderId={order.id} kind={kind} canRevise={canCreate && steps.canRevise} canCancel={canCreate && steps.canCancel} />
                </section>
              ) : null}
              {order.status === 'CANCELLED' ? <p className="rounded-card border border-line bg-tint/50 p-5 text-sm text-muted">This order was cancelled. It stays here for the record.</p> : null}
              {order.despatchPass ? (
                <section className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface p-4 sm:p-5" aria-label="Warehouse despatch status">
                  <div>
                    <p className="micro text-muted">Warehouse despatch & gate pass</p>
                    <p className="mt-1 text-sm font-semibold text-ink tabular-nums">
                      {order.despatchPass.passNumber} · {DESPATCH_STATUS_LABEL[order.despatchPass.status]}
                      {order.despatchPass.vehicleNumber ? ` · Vehicle ${order.despatchPass.vehicleNumber}` : ''}
                    </p>
                  </div>
                  {canOpen(profile, '/despatch') ? (
                    <Link href="/despatch" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                      Open Despatch
                    </Link>
                  ) : null}
                </section>
              ) : null}
              {isLockedStatus(order.status) ? (
                <DeliveryPanel
                  orderId={order.id}
                  deliveredAt={order.deliveredAt}
                  deliveredBy={order.deliveredBy}
                  canMarkDelivered={canCreate && steps.canMarkDelivered}
                  canLogClaims={canLogClaims}
                />
              ) : null}
              {order.deliveredAt || orderClaims.length > 0 ? (
                <OrderClaimsPanel
                  orderId={order.id}
                  claims={orderClaims}
                  delivered={Boolean(order.deliveredAt)}
                  canLogClaims={canLogClaims}
                  isOwner={isOwner}
                  claimQr={claimQr}
                />
              ) : null}
              {despatch ? <DespatchStatusCard passNumber={despatch.passNumber} status={despatch.status} /> : null}
              {canSendToWarehouse ? <SendToWarehouseCard orderId={order.id} /> : null}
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
                  canCollectPayments={canCreate || canVerifyPayments}
                  canVerifyPayments={canVerifyPayments}
                  gatePass={despatch?.passNumber ?? null}
                />
              ) : null}
            </>
          )}
        </div>

        <aside className="flex min-w-0 flex-col gap-5 lg:sticky lg:top-24 lg:col-span-5 xl:col-span-4">
          <Summary order={order} />
          <div className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5 sm:p-6">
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
    <section className="rounded-card border border-line bg-surface p-5 sm:p-6" aria-labelledby="summary-title">
      <h2 id="summary-title" className="mb-4 font-display text-[22px] leading-tight font-bold tracking-[-0.02em]">
        Summary
      </h2>
      <dl className="flex flex-col gap-2.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-3">
            <dt className="text-muted tabular-nums">{k}</dt>
            <dd className="font-medium text-ink tabular-nums">
              <SettleValue value={v} />
            </dd>
          </div>
        ))}
        <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-line pt-3.5 text-base">
          <dt className="font-semibold text-ink">Grand total</dt>
          <dd className="font-semibold text-ink tabular-nums">
            <SettleValue value={formatRupees(t.grandTotal)} />
          </dd>
        </div>
        {showAdvance ? (
          <>
            <div className="flex items-baseline justify-between gap-3 pt-1">
              <dt className="text-muted">Advance paid</dt>
              <dd className="font-medium text-ink tabular-nums">
                <SettleValue value={formatRupees(order.advance.paid)} />
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-muted tabular-nums">Discount earned ({order.advance.rate}%)</dt>
              <dd className="font-medium text-ok tabular-nums">
                <SettleValue value={`- ${formatRupees(order.advance.discount)}`} />
              </dd>
            </div>
            <div className={cn('mt-1 flex items-baseline justify-between gap-3 border-t border-line pt-3.5 text-base')}>
              <dt className="font-semibold text-ink">Balance payable</dt>
              <dd className="font-semibold text-primary tabular-nums">
                <SettleValue value={formatRupees(order.advance.balance)} />
              </dd>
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
    <section className="rounded-card border border-line bg-surface p-5 text-sm sm:p-6" aria-labelledby="cust-title">
      <h2 id="cust-title" className="mb-3 font-display text-[22px] leading-tight font-bold tracking-[-0.02em]">
        Customer
      </h2>
      <p className="font-semibold text-ink">{c.business || c.name}</p>
      {c.business ? <p className="mt-0.5 text-muted">{c.name}</p> : null}
      <p className="mt-1 text-muted tabular-nums">{c.mobile}</p>
      {c.gstin ? <p className="mt-1.5 text-xs tracking-[0.04em] text-muted tabular-nums break-all">{c.gstin}</p> : null}
      {c.billing ? <p className="mt-2.5 leading-relaxed text-ink-2 break-words">{c.billing}</p> : null}
    </section>
  );
}

const claimFmt = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

function OrderClaimsPanel({
  orderId,
  claims,
  delivered,
  canLogClaims,
  isOwner,
  claimQr,
}: {
  orderId: string;
  claims: OrderClaimSummary[];
  delivered: boolean;
  canLogClaims: boolean;
  isOwner: boolean;
  claimQr: Map<string, QrPrintItem[]>;
}) {
  return (
    <section className="overflow-hidden rounded-card border border-line bg-surface" aria-labelledby="order-claims-title">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4 sm:px-6">
        <div>
          <h2 id="order-claims-title" className="font-display text-[22px] leading-tight font-bold tracking-[-0.02em]">
            Returns and damage claims
          </h2>
          <p className="mt-0.5 text-xs text-muted">Linked claims raised against delivered items in this order.</p>
        </div>
        {delivered && canLogClaims ? (
          <Link href={`/claims/new?orderId=${orderId}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            <TriangleAlert className="size-3.5" aria-hidden /> Log Claim
          </Link>
        ) : null}
      </div>
      {claims.length === 0 ? (
        <p className="px-5 py-5 text-sm text-muted sm:px-6">No return or damage claims logged for this order yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {claims.map((cl) => (
            <li key={cl.id} className="flex flex-col gap-1.5 px-5 py-4 sm:px-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-ink">{CLAIM_TYPE_LABEL[cl.claimType as ClaimType]?.label ?? cl.claimType}</span>
                  <ClaimStatusBadge status={cl.status as ClaimStatus} />
                </div>
                <span className="text-xs text-muted tabular-nums">
                  {claimFmt.format(new Date(cl.createdAt))}
                  {cl.loggedByName ? ` · ${cl.loggedByName}` : ''}
                </span>
              </div>
              <p className="text-sm text-ink-2">
                {cl.productName ?? 'Item'}{' '}
                {cl.skuScanned ? <span className="text-muted tabular-nums tracking-[0.04em]">({cl.skuScanned})</span> : null}
                {' · '}
                <span className="font-medium tabular-nums">Qty {cl.quantity}</span>
              </p>
              {cl.notes ? <p className="text-sm text-muted whitespace-pre-line">{cl.notes}</p> : null}
              {isOwner || claimQr.has(cl.id) ? (
                <div className="flex flex-wrap items-center gap-x-4">
                  {claimQr.has(cl.id) ? <ProductQrPrint items={claimQr.get(cl.id)!} fileStem={cl.skuScanned ?? 'claim'} trigger="Print QR" compact /> : null}
                  {isOwner ? (
                    <Link href={`/admin/claims?status=${cl.status}`} className="hit-44 inline-flex items-center text-xs font-semibold text-primary underline underline-offset-4">
                      Review in admin claims
                    </Link>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
