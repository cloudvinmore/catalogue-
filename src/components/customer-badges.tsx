import { SEGMENT_LABEL, SEGMENT_SHORT, type HealthStatus, type Segment } from '@/lib/customer-shared';
import { HEALTH_LABEL } from '@/lib/gst/types';
import { StatusDot } from '@/components/ledger';
import { cn } from '@/lib/utils';

const HEALTH_STYLE: Record<HealthStatus, { dot: string; chip: string }> = {
  HEALTHY: { dot: 'bg-ok', chip: 'border-ok/25 bg-ok/[0.07] text-ok' },
  CAUTION: { dot: 'bg-accent', chip: 'border-accent/30 bg-accent/[0.08] text-accent-strong' },
  HIGH_RISK: { dot: 'bg-danger', chip: 'border-danger/25 bg-danger/[0.06] text-danger' },
  NOT_CHECKED: { dot: 'bg-line-strong', chip: 'border-line bg-tint/70 text-muted' },
};

/** Traffic-light GST health: a coloured dot plus the word, never colour alone. */
export function HealthBadge({ status, className }: { status: HealthStatus; className?: string }) {
  const s = HEALTH_STYLE[status];
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap', s.chip, className)}>
      <span className={cn('size-1.5 rounded-full', s.dot)} aria-hidden />
      {status === 'NOT_CHECKED' ? 'GST not checked' : `GST ${HEALTH_LABEL[status].toLowerCase()}`}
    </span>
  );
}

/** The ledger's quieter GST health: the same dot and words, no chip. */
export function HealthDot({ status, className }: { status: HealthStatus; className?: string }) {
  return (
    <StatusDot dot={HEALTH_STYLE[status].dot} className={className}>
      {status === 'NOT_CHECKED' ? 'GST not checked' : `GST ${HEALTH_LABEL[status].toLowerCase()}`}
    </StatusDot>
  );
}

export function SegmentBadge({ segment, short = false, className }: { segment: Segment; short?: boolean; className?: string }) {
  return (
    <span className={cn('inline-flex items-center rounded-full border border-line bg-tint px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-ink', className)}>
      {short ? SEGMENT_SHORT[segment] : SEGMENT_LABEL[segment]}
    </span>
  );
}
