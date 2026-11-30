import { SEGMENT_LABEL, SEGMENT_SHORT, type HealthStatus, type Segment } from '@/lib/customer-shared';
import { HEALTH_LABEL } from '@/lib/gst/types';
import { cn } from '@/lib/utils';

const HEALTH_STYLE: Record<HealthStatus, { dot: string; chip: string }> = {
  HEALTHY: { dot: 'bg-ok', chip: 'border-ok/30 bg-ok/5 text-ok' },
  CAUTION: { dot: 'bg-accent', chip: 'border-accent/40 bg-accent/10 text-accent-strong' },
  HIGH_RISK: { dot: 'bg-danger', chip: 'border-danger/30 bg-danger/5 text-danger' },
  NOT_CHECKED: { dot: 'bg-line-strong', chip: 'border-line bg-paper text-muted' },
};

/** Traffic-light GST health: a coloured dot plus the word, never colour alone. */
export function HealthBadge({ status, className }: { status: HealthStatus; className?: string }) {
  const s = HEALTH_STYLE[status];
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold', s.chip, className)}>
      <span className={cn('size-2 rounded-full', s.dot)} aria-hidden />
      {status === 'NOT_CHECKED' ? 'GST not checked' : `GST ${HEALTH_LABEL[status].toLowerCase()}`}
    </span>
  );
}

export function SegmentBadge({ segment, short = false, className }: { segment: Segment; short?: boolean; className?: string }) {
  return (
    <span className={cn('inline-flex items-center rounded-full border border-line bg-paper px-2.5 py-0.5 text-xs font-medium text-ink', className)}>
      {short ? SEGMENT_SHORT[segment] : SEGMENT_LABEL[segment]}
    </span>
  );
}
