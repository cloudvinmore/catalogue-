import { StatusDot } from '@/components/ledger';
import { STATUS_LABEL, type OrderStatus } from '@/lib/orders-shared';
import { cn } from '@/lib/utils';

/** The two milestones that earn a filled badge: the PI is locked (stock committed) and the money is all in. */
const FILLED: Partial<Record<OrderStatus, string>> = {
  PI_LOCKED: 'border-primary bg-primary text-on-primary',
  FULLY_PAID: 'border-ok bg-ok text-on-primary',
};

/** Every other status is a quiet dot and the word. */
const DOT: Record<OrderStatus, string> = {
  DRAFT: 'bg-line-strong',
  QUOTATION_SENT: 'bg-ink-2',
  PENDING_STOCK_CHECK: 'bg-accent',
  STOCK_VERIFIED: 'bg-ok',
  PI_LOCKED: 'bg-primary',
  ADVANCE_PAID: 'bg-ok',
  FULLY_PAID: 'bg-ok',
  CANCELLED: 'bg-muted',
};

/** Status as words. Only "PI locked" and "Paid in full" are filled badges; the rest stay quiet so the ledger reads calmly. */
export function OrderStatusBadge({ status, className }: { status: OrderStatus; className?: string }) {
  const filled = FILLED[status];
  if (filled) {
    return <span className={cn('inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap', filled, className)}>{STATUS_LABEL[status]}</span>;
  }
  return (
    <StatusDot dot={DOT[status]} className={cn(status === 'CANCELLED' && 'text-muted line-through', className)}>
      {STATUS_LABEL[status]}
    </StatusDot>
  );
}
