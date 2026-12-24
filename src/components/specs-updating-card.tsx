import { Ruler } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Shown on a product page in place of the specification table while the product has no details yet (`hasDetailedSpecs` in
 * `lib/specs.ts` decides, and flips by itself once a description or any spec is saved). Calm, no alarm colour: the photos, colours,
 * availability and prices are real; only the measurements, materials and packing are still being written up.
 *
 * `audience` only changes who to ask; `internal` (Digital Marketing, Operations) is told the fact alone, since they do not sell. No price, customer detail or stock figure here, so it is safe for every role.
 */
export type SpecsAudience = 'staff' | 'internal' | 'dealer' | 'present';

const ASK: Record<SpecsAudience, string | null> = {
  staff: 'Ask the office for exact sizes.',
  internal: null,
  dealer: 'Ask your INDFURN salesperson for exact sizes.',
  // Facing a customer: nothing about internal desks.
  present: null,
};

export function SpecsUpdatingCard({ audience, contact, className }: { audience: SpecsAudience; /** Who to reach, as buttons. Never on a presented screen. */ contact?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-start gap-3 rounded-card border border-line bg-tint/55 px-4 py-3 text-sm text-ink-2', className)}>
      <Ruler className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
      <div className="min-w-0 flex-1">
        <p>
          <span className="font-semibold text-ink">{audience === 'internal' ? 'Measurements not added yet.' : 'Measurements coming soon.'}</span> {ASK[audience]}
        </p>
        {contact ? <div className="mt-2.5 flex flex-wrap gap-2 empty:hidden">{contact}</div> : null}
      </div>
    </div>
  );
}
