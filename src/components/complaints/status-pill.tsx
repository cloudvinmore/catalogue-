import type { ComplaintStatus } from '@/lib/complaints/shared';
import { cn } from '@/lib/utils';

const WAITING = { dot: 'bg-accent', pill: 'border-accent/30 bg-accent/[0.07]' };
const GOOD = { dot: 'bg-ok', pill: 'border-ok/30 bg-ok/[0.07]' };
const TONE: Record<ComplaintStatus, { dot: string; pill: string }> = {
  REGISTERED: { dot: 'bg-gold', pill: 'border-gold/40 bg-gold-soft' },
  AWAITING_INSPECTION: WAITING,
  INSPECTED: WAITING,
  APPROVED: GOOD,
  REJECTED: { dot: 'bg-danger', pill: 'border-danger/25 bg-danger/[0.06]' },
  PICKED_UP: GOOD,
  CLOSED: { dot: 'bg-muted', pill: 'border-line bg-tint' },
};

/** A complaint's status: a tinted pill with a dot. The word carries the meaning; the colour only reinforces it. */
export function StatusPill({ status, children, className }: { status: ComplaintStatus; children: React.ReactNode; className?: string }) {
  const tone = TONE[status];
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs leading-none font-semibold whitespace-nowrap text-ink', tone.pill, className)}>
      <span className={cn('size-1.5 shrink-0 rounded-full', tone.dot)} aria-hidden />
      {children}
    </span>
  );
}
