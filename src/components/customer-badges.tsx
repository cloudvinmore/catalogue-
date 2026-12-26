import Link from '@/components/app-link';
import { CUSTOMER_TYPE_LABEL, SEGMENT_SHORT, type HealthStatus, type Segment } from '@/lib/customer-shared';
import { HEALTH_LABEL } from '@/lib/gst/types';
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

export function SegmentBadge({ segment, short = false, label, className }: { segment: Segment; short?: boolean; /** Overrides the standard wording. */ label?: string; className?: string }) {
  return (
    <span className={cn('inline-flex items-center rounded-full border border-line bg-tint px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-ink', className)}>
      {label ?? (short ? SEGMENT_SHORT[segment] : CUSTOMER_TYPE_LABEL[segment === 'RETAIL' ? 'retail' : segment === 'ARCHITECT_DESIGNER' ? 'architect' : 'dealer'])}
    </span>
  );
}

/** What is still to be asked for. One label everywhere, the same rule as the "Incomplete profile" count; `href` makes it the way there. */
export function MissingBadge({ gstMissing, complete, href, brief = false, className }: { gstMissing: boolean; complete: boolean; href?: string; /** On a list card: the two words, without what is missing. */ brief?: boolean; className?: string }) {
  if (!gstMissing && complete) return null;
  const text = gstMissing && complete && !brief ? 'Incomplete profile: GST number' : 'Incomplete profile';
  const style = cn('inline-flex items-center rounded-full bg-gold-soft px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-gold-ink', className);
  return href ? (
    <Link href={href} className={cn(style, 'hit-44 relative z-10 underline underline-offset-2')}>
      {text}
    </Link>
  ) : (
    <span className={style}>{text}</span>
  );
}
