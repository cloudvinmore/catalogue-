import { STATUS_LABEL, type OrderStatus } from '@/lib/orders-shared';
import { cn } from '@/lib/utils';

const tone: Record<OrderStatus, string> = {
  DRAFT: 'border-line bg-tint text-ink-2',
  QUOTATION_SENT: 'border-line-strong bg-soft/75 text-ink',
  PENDING_STOCK_CHECK: 'border-accent/30 bg-accent/[0.09] text-accent-strong',
  STOCK_VERIFIED: 'border-ok/25 bg-ok/[0.07] text-ok',
  PI_LOCKED: 'border-primary bg-primary text-on-primary',
  ADVANCE_PAID: 'border-ok/30 bg-ok/[0.09] text-ok',
  FULLY_PAID: 'border-ok bg-ok text-on-primary',
  CANCELLED: 'border-line bg-tint/60 text-muted line-through',
};

/** Status as words on a quiet chip. Colour only reinforces the word. */
export function OrderStatusBadge({ status, className }: { status: OrderStatus; className?: string }) {
  return <span className={cn('inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap', tone[status], className)}>{STATUS_LABEL[status]}</span>;
}
