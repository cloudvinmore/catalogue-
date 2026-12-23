import { SettleValue } from '@/components/motion/settle-value';
import { formatRupees } from '@/lib/money';
import type { OrderView } from '@/lib/orders-shared';
import { cn } from '@/lib/utils';

export type SummaryOrder = Pick<OrderView, 'totals' | 'gstType'> & { advance?: OrderView['advance'] };

/** Subtotal, taxable value, the GST split and the grand total, on the draft, the issued document and the preview. */
export function OrderSummary({ order, className }: { order: SummaryOrder; className?: string }) {
  const t = order.totals;
  const one = t.byRate.length === 1 ? t.byRate[0].rate : null;
  const rows: [string, string, boolean?][] = [
    [t.gstInclusive ? 'Subtotal (GST included)' : 'Subtotal', formatRupees(t.subtotal)],
    ...(t.itemDiscountTotal > 0 ? ([['Item discounts', `− ${formatRupees(t.itemDiscountTotal)}`]] as [string, string][]) : []),
    ...(t.looseTotal > 0 ? ([['Loose-piece charge', formatRupees(t.looseTotal)]] as [string, string][]) : []),
    ['Taxable value', formatRupees(t.taxable)],
    ...(order.gstType === 'INTRA_STATE'
      ? ([
          [one != null ? `CGST ${one / 2}%` : 'CGST', formatRupees(t.cgst)],
          [one ? `SGST ${one / 2}%` : 'SGST', formatRupees(t.sgst)],
        ] as [string, string][])
      : ([[one ? `IGST ${one}%` : 'IGST', formatRupees(t.igst)]] as [string, string][])),
  ];
  const advance = order.advance && order.advance.paid > 0 ? order.advance : null;
  return (
    <section className={cn('rounded-card border border-line bg-surface p-4 sm:p-6', className)} aria-label="Summary">
      <h2 className="text-lg leading-tight font-semibold">
        Summary
      </h2>
      <p className="mt-1 mb-4 text-[13px] text-muted tabular-nums">
        {t.gstInclusive ? 'MRP rates, GST included' : one ? `Rates + GST ${one}%` : 'Rates + GST'}
      </p>
      <dl className="flex flex-col gap-3 text-[15px]">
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
            <SettleValue value={formatRupees(t.grandTotal)} />
          </dd>
        </div>
        {advance ? (
          <>
            <div className="flex items-baseline justify-between gap-3 pt-1">
              <dt className="text-muted">Advance paid</dt>
              <dd className="font-medium text-ink tabular-nums">
                <SettleValue value={formatRupees(advance.paid)} />
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-muted tabular-nums">Discount earned ({advance.rate}%)</dt>
              <dd className="font-medium text-ok tabular-nums">
                <SettleValue value={`− ${formatRupees(advance.discount)}`} />
              </dd>
            </div>
            <div className={cn('mt-1 flex items-baseline justify-between gap-3 border-t border-line pt-3.5 text-base')}>
              <dt className="font-semibold text-ink">Balance payable</dt>
              <dd className="font-semibold text-primary tabular-nums">
                <SettleValue value={formatRupees(advance.balance)} />
              </dd>
            </div>
          </>
        ) : null}
      </dl>
    </section>
  );
}
