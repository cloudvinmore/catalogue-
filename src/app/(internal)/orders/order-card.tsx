import Link from '@/components/app-link';
import { DotList } from '@/components/dot-list';
import { Monogram } from '@/components/monogram';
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
/** "today" inside a sentence; a date keeps its capitals ("21 Dec"). */
const said = (d: string) => formatHumanDay(d).replace(/^[TY]/, (c) => c.toLowerCase());

/** One document, short enough to scan: who it is for and its total, its number and size, the one date that matters; then its state beside one main button and `⋯`. */
export function OrderCard({ row, followup, showMaker }: { row: OrderListRow; /** The customer's next follow-up (YYYY-MM-DD), for a draft. */ followup?: string; /** Say whose it is, for people who see everyone's. */ showMaker: boolean }) {
  const name = row.customerBusiness || row.customerName;
  const state = stateOf(row);
  const draft = row.status === 'DRAFT';
  const pi = isLockedStatus(row.status);
  const until = row.validUntil ? day(row.validUntil) : null;
  const validity = row.validUntil ? validityState(row.validUntil) : null;
  const overdue = draft && followup != null && followup < istDay();
  const payment = row.status === 'FULLY_PAID' ? 'Paid in full' : row.status === 'ADVANCE_PAID' ? 'Advance paid' : 'Payment not recorded';
  // The one date (or, on an earlier proforma, the payment) somebody scanning the list is looking for.
  const when = draft && followup ? `${overdue ? 'Follow-up due' : 'Follow-up'} ${said(followup)}` : until ? `${validity === 'expired' ? 'Expired' : 'Valid until'} ${said(until)}` : pi ? payment : `Updated ${said(day(row.updatedAt))}`;
  const about = [row.customerBusiness ? row.customerName : null, showMaker && row.madeBy ? `by ${row.madeBy}` : null].filter((p): p is string => Boolean(p));

  return (
    <article className="relative flex h-full flex-col gap-2.5 rounded-card border border-line bg-surface p-3 pl-3.5 shadow-contact transition-colors has-[[data-open]:hover]:border-line-strong">
      <div className="flex items-start gap-3">
        {row.imageUrl ? (
          <img src={row.imageUrl} alt="" width={44} height={44} loading="lazy" decoding="async" className="size-11 shrink-0 rounded-field border border-line bg-tint/40 object-cover object-[50%_72%]" />
        ) : (
          <Monogram name={name} />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <h3 className="min-w-0 text-base leading-snug font-semibold text-ink">
              <Link data-open href={`/orders/${row.id}`} className="line-clamp-2 break-words after:absolute after:inset-0 after:rounded-card focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-primary">
                {name}
              </Link>
            </h3>
            <p className="above-mark pointer-events-none shrink-0 text-base leading-snug font-bold text-ink tabular-nums">{formatINR(row.grandTotal)}</p>
          </div>
          <p className="mt-0.5 truncate text-sm text-ink-2 tabular-nums">
            <DotList parts={[row.docNumber ?? (draft ? 'Draft quotation' : 'No document number'), `${row.itemCount} ${row.itemCount === 1 ? 'product' : 'products'}`]} />
          </p>
          <p className="mt-0.5 truncate text-[13px] text-muted tabular-nums">
            <span className={cn(overdue || validity === 'expired' ? 'font-medium text-danger' : validity === 'soon' ? 'font-medium text-gold-ink' : (until || (draft && followup)) && 'font-medium text-ink-2')}>{when}</span>
            {validity === 'soon' ? <span className="sr-only">, expiring soon</span> : null}
            {about.length ? ' · ' : null}
            <DotList parts={about} />
          </p>
        </div>
      </div>

      <div className="mt-auto flex items-center gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium', state.className)}>{state.label}</span>
          {row.blocked ? (
            <Link href={`/orders/${row.id}`} aria-label={`${row.blocked} ${row.blocked === 1 ? 'product' : 'products'} unavailable, open the quotation`} className="hit-44 relative z-10 inline-flex items-center rounded-full bg-danger/[0.08] px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-danger tabular-nums">
              {row.blocked} unavailable
            </Link>
          ) : row.outdatedPrices ? (
            <Link href={`/orders/${row.id}#prices`} aria-label="Prices have changed, review them" className="hit-44 relative z-10 inline-flex items-center rounded-full bg-accent/[0.09] px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-accent-strong">
              Prices changed
            </Link>
          ) : null}
        </div>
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
      </div>
    </article>
  );
}
