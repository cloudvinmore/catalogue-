import { STATUS_LABEL, type OrderStatus } from '@/lib/orders-shared';
import { cn } from '@/lib/utils';

const tone: Record<OrderStatus, string> = {
  DRAFT: 'border-line bg-paper text-muted',
  QUOTATION_SENT: 'border-ink/25 bg-ink/5 text-ink',
  PENDING_STOCK_CHECK: 'border-accent/40 bg-accent/10 text-accent-strong',
  STOCK_VERIFIED: 'border-ok/30 bg-ok/5 text-ok',
  PI_LOCKED: 'border-primary bg-primary text-on-primary',
  ADVANCE_PAID: 'border-ok/40 bg-ok/10 text-ok',
  FULLY_PAID: 'border-ok bg-ok text-white',
  CANCELLED: 'border-line bg-paper text-muted line-through',
};

/** Status as words on a quiet chip. Colour only reinforces the word. */
export function OrderStatusBadge({ status, className }: { status: OrderStatus; className?: string }) {
  return <span className={cn('inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap', tone[status], className)}>{STATUS_LABEL[status]}</span>;
}
