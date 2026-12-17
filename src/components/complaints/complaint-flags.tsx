import { TriangleAlert } from 'lucide-react';
import { PRIORITY_LABEL, type Priority } from '@/lib/complaints/shared';
import { cn } from '@/lib/utils';

const PILL = 'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-tight font-semibold';

/**
 * The priority pill. Staff and Team screens only: it comes from the assessment and the office record, which a dealer never
 * sees. There is no location pill: every visit and pickup is at the dealer's premises.
 */
export function ComplaintFlags({ priority, className }: { priority?: Priority | null; className?: string }) {
  if (!priority) return null;
  return (
    <span className={cn('flex flex-wrap items-center gap-1.5', className)}>
      <span className={cn(PILL, priority === 'HIGH' ? 'border-danger/25 bg-danger/[0.06] text-danger' : 'border-line bg-tint text-ink-2')}>
        {priority === 'HIGH' ? <TriangleAlert className="size-3" aria-hidden /> : null}
        {PRIORITY_LABEL[priority]} priority
      </span>
    </span>
  );
}
