import { SettleValue } from '@/components/motion/settle-value';
import { formatINR } from '@/lib/money';
import type { OrderView } from '@/lib/orders-shared';
import { cn } from '@/lib/utils';

export type SummaryOrder = Pick<OrderView, 'totals' | 'gstType'> & { advance?: OrderView['advance'] };

/** Subtotal, taxable value, the GST split and the grand total, on the draft, the issued document and the preview. */
export function OrderSummary({ order, place = false, className }: { order: SummaryOrder; /** Say where it is delivered: it decides the tax lines below. Left out while that can still be chosen. */ place?: boolean; className?: string }) {
  const t = order.totals;
  const one = t.byRate.length === 1 ? t.byRate[0].rate : null;
  const rows: [string, string, boolean?][] = [
    [t.gstInclusive ? 'Subtotal (GST included)' : 'Subtotal', formatINR(t.subtotal)],
    ...(t.itemDiscountTotal > 0 ? ([['Item discounts', `− ${formatINR(t.itemDiscountTotal)}`]] as [string, string][]) : []),
    ...(t.looseTotal > 0 ? ([['Loose-piece charge', formatINR(t.looseTotal)]] as [string, string][]) : []),
    // the same figure as the subtotal unless a discount, a charge or included GST moves it
    ...(t.taxable !== t.subtotal ? ([['Taxable value', formatINR(t.taxable)]] as [string, string][]) : []),
    ...(order.gstType === 'INTRA_STATE'
      ? ([
          [one != null ? `CGST ${one / 2}%` : 'CGST', formatINR(t.cgst)],
          [one ? `SGST ${one / 2}%` : 'SGST', formatINR(t.sgst)],
        ] as [string, string][])
      : ([[one ? `IGST ${one}%` : 'IGST', formatINR(t.igst)]] as [string, string][])),
  ];
  const advance = order.advance && order.advance.paid > 0 ? order.advance : null;
  return (
    <section className={cn('rounded-card border border-line bg-surface p-4 lg:p-6', className)} aria-label="Summary">
      <h2 className="text-lg leading-tight font-semibold">
        Summary
      </h2>
      <p className="mt-1 mb-3.5 text-[13px] text-pretty text-muted tabular-nums">
        {t.gstInclusive ? 'Retail price (MRP), GST included' : one ? `Dealer price + GST ${one}%` : 'Dealer price + GST'}
        {place ? (order.gstType === 'INTRA_STATE' ? '. Delivery within Kerala, so CGST + SGST' : '. Delivery to another state, so IGST') : ''}
      </p>
      <dl className="above-mark flex flex-col gap-3 text-[15px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-3">
            <dt className="text-muted tabular-nums">{k}</dt>
            <dd className="font-medium text-ink tabular-nums">
              <SettleValue value={v} />
            </dd>
          </div>
        ))}
        <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-line pt-3.5 text-lg">
          <dt className="font-semibold text-ink">Grand total</dt>
          <dd className="font-bold text-ink tabular-nums">
            <SettleValue value={formatINR(t.grandTotal)} />
          </dd>
        </div>
        {advance ? (
          <>
            <div className="flex items-baseline justify-between gap-3 pt-1">
              <dt className="text-muted">Advance paid</dt>
              <dd className="font-medium text-ink tabular-nums">
                <SettleValue value={formatINR(advance.paid)} />
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-muted tabular-nums">Discount earned ({advance.rate}%)</dt>
              <dd className="font-medium text-ok tabular-nums">
                <SettleValue value={`− ${formatINR(advance.discount)}`} />
              </dd>
            </div>
            <div className={cn('mt-1 flex items-baseline justify-between gap-3 border-t border-line pt-3.5 text-base')}>
              <dt className="font-semibold text-ink">Balance payable</dt>
              <dd className="font-semibold text-primary tabular-nums">
                <SettleValue value={formatINR(advance.balance)} />
              </dd>
            </div>
          </>
        ) : null}
      </dl>
    </section>
  );
}
