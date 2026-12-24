import { CalendarDays } from 'lucide-react';
import Link from '@/components/app-link';
import { DotList } from '@/components/dot-list';
import { Monogram } from '@/components/monogram';
import { SEGMENT_SHORT } from '@/lib/customer-shared';
import { formatHumanDay, istDay } from '@/lib/ist-date';
import { formatINR } from '@/lib/money';
import { isLockedStatus, nextSteps, validityState, type OrderListRow } from '@/lib/orders-shared';
import { cn } from '@/lib/utils';
import { OrderCardActions } from './order-card-actions';

type State = { label: string; className: string };
const stateOf = (r: OrderListRow): State =>
  r.status === 'CANCELLED'
    ? { label: 'Cancelled', className: 'bg-tint text-muted' }
    : isLockedStatus(r.status)
      ? { label: 'Proforma', className: 'bg-primary/[0.1] text-ink' }
      : r.status === 'QUOTATION_SENT'
        ? { label: 'Sent', className: 'bg-ok/10 text-ok' }
        : r.status === 'DRAFT'
          ? { label: 'Draft', className: 'bg-gold-soft text-gold-ink' }
          : { label: 'Stock review', className: 'bg-tint text-ink-2' };

const day = (iso: string) => istDay(new Date(iso));

/** One document: who it is for, its state and total, then its number and dates, then what to do next with it. */
export function OrderCard({ row, followup, showMaker }: { row: OrderListRow; /** The customer's next follow-up (YYYY-MM-DD), for a draft. */ followup?: string; /** Say whose it is, for people who see everyone's. */ showMaker: boolean }) {
  const name = row.customerBusiness || row.customerName;
  const state = stateOf(row);
  const draft = row.status === 'DRAFT';
  const pi = isLockedStatus(row.status);
  const contact = [row.customerBusiness ? row.customerName : null, row.town, SEGMENT_SHORT[row.segment]].filter((p): p is string => Boolean(p));
  const facts = [
    `${row.itemCount} ${row.itemCount === 1 ? 'product' : 'products'}`,
    row.issuedAt && !draft ? `Sent ${formatHumanDay(day(row.issuedAt)).replace(/^[TY]/, (c) => c.toLowerCase())}` : `Updated ${formatHumanDay(day(row.updatedAt)).replace(/^[TY]/, (c) => c.toLowerCase())}`,
  ];
  const today = istDay();
  const until = row.validUntil ? day(row.validUntil) : null;
  const validity = row.validUntil ? validityState(row.validUntil) : null;
  const lapsed = validity === 'expired';
  const payment = row.status === 'FULLY_PAID' ? 'Paid in full' : row.status === 'ADVANCE_PAID' ? 'Advance paid' : 'Not recorded';

  return (
    <article className="relative flex h-full flex-col rounded-panel border border-line bg-surface shadow-contact transition-colors has-[[data-open]:hover]:border-line-strong">
      <div className="flex items-start gap-3 p-4 sm:px-5">
        {row.imageUrl ? (
          <img src={row.imageUrl} alt="" width={56} height={56} loading="lazy" decoding="async" className="size-14 shrink-0 rounded-field border border-line bg-tint/40 object-cover object-[50%_72%]" />
        ) : (
          <Monogram name={name} />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <h3 className="min-w-0 text-base leading-snug font-semibold text-ink">
              <Link data-open href={`/orders/${row.id}`} className="line-clamp-3 break-words after:absolute after:inset-0 after:rounded-panel focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-primary">
                {name}
              </Link>
            </h3>
            <p className="shrink-0 text-base leading-snug font-bold text-ink tabular-nums">{formatINR(row.grandTotal)}</p>
          </div>
          <p className="mt-1 text-sm break-words text-ink-2">
            <DotList parts={contact} />
          </p>
          {showMaker && row.madeBy ? (
            <p className="mt-0.5 text-sm text-muted">
              {draft ? 'Prepared by' : 'Quoted by'} {row.madeBy}
            </p>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium', state.className)}>{state.label}</span>
            {row.blocked ? (
              <Link href={`/orders/${row.id}`} className="hit-44 relative z-10 inline-flex items-center rounded-full bg-danger/[0.08] px-2.5 py-0.5 text-xs font-medium text-danger tabular-nums underline underline-offset-2">
                Needs attention · {row.blocked} {row.blocked === 1 ? 'product' : 'products'} unavailable
              </Link>
            ) : row.outdatedPrices ? (
              <Link href={`/orders/${row.id}#prices`} className="hit-44 relative z-10 inline-flex items-center rounded-full bg-accent/[0.09] px-2.5 py-0.5 text-xs font-medium text-accent-strong underline underline-offset-2">
                Prices have changed, review
              </Link>
            ) : null}
          </div>
        </div>
      </div>

      <dl className="mt-auto grid grid-cols-[1.25fr_1fr] divide-x sm:grid-cols-2 divide-line border-t border-line">
        <div className="min-w-0 px-4 py-3 sm:px-5">
          <dt className="truncate text-sm font-medium text-ink tabular-nums">{row.docNumber ?? (draft ? 'Draft quotation' : 'No document number')}</dt>
          <dd className="mt-0.5 text-[13px] text-muted tabular-nums">
            <DotList parts={facts} />
          </dd>
        </div>
        <div className="min-w-0 px-4 py-3 sm:px-5">
          <dt className="flex items-center gap-1.5 text-[13px] text-muted">
            <CalendarDays className="size-4 shrink-0" aria-hidden />
            {draft ? 'Next follow-up' : until ? 'Valid until' : pi ? 'Payment' : 'Last updated'}
          </dt>
          <dd className={cn('mt-0.5 text-sm tabular-nums', draft && !followup ? 'text-muted' : lapsed || (draft && followup && followup < today) ? 'font-medium text-danger' : validity === 'soon' ? 'font-medium text-gold-ink' : 'font-medium text-ink')}>
            {draft ? (followup ? formatHumanDay(followup) : 'None planned') : until ? formatHumanDay(until) : pi ? payment : formatHumanDay(day(row.updatedAt))}
            {lapsed ? <span className="sr-only">, expired</span> : validity === 'soon' ? <span className="sr-only">, expiring soon</span> : null}
          </dd>
        </div>
      </dl>

      <OrderCardActions
        orderId={row.id}
        customerId={row.customerId}
        kind={draft ? 'draft' : nextSteps(row.status).canRevise ? 'quotation' : pi ? 'pi' : 'other'}
        docNumber={row.docNumber}
        customer={name}
        contact={row.customerName}
        whatsapp={row.whatsapp || row.mobile}
        total={row.grandTotal}
        version={row.updatedAt}
        empty={row.itemCount === 0}
        blocked={row.blocked > 0}
      />
    </article>
  );
}
