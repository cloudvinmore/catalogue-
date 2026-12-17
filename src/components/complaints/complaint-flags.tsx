import { MapPin, TriangleAlert } from 'lucide-react';
import { PRIORITY_LABEL, SERVICE_LOCATION_LABEL, type Priority, type ServiceLocation } from '@/lib/complaints/shared';
import { cn } from '@/lib/utils';

const PILL = 'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-tight font-semibold';

/**
 * Priority and service location as two small pills. Staff and Team screens only: both come from the assessment and the office
 * record, which a dealer never sees.
 */
export function ComplaintFlags({ priority, location, className }: { priority?: Priority | null; location?: ServiceLocation | null; className?: string }) {
  if (!priority && !location) return null;
  return (
    <span className={cn('flex flex-wrap items-center gap-1.5', className)}>
      {priority ? (
        <span className={cn(PILL, priority === 'HIGH' ? 'border-danger/25 bg-danger/[0.06] text-danger' : 'border-line bg-tint text-ink-2')}>
          {priority === 'HIGH' ? <TriangleAlert className="size-3" aria-hidden /> : null}
          {PRIORITY_LABEL[priority]} priority
        </span>
      ) : null}
      {location ? (
        <span className={cn(PILL, 'border-line bg-tint text-ink-2')}>
          <MapPin className="size-3" aria-hidden />
          {SERVICE_LOCATION_LABEL[location]}
        </span>
      ) : null}
    </span>
  );
}
