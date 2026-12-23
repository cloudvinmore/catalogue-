import { Ruler } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Shown on a product page in place of the specification table while the product has no details yet (`hasDetailedSpecs` in
 * `lib/specs.ts` decides, and flips by itself once a description or any spec is saved). Calm, no alarm colour: the photos, colours,
 * availability and prices are real; only the measurements, materials and packing are still being written up.
 *
 * `audience` only changes who to ask. No price, customer detail or stock figure here, so it is safe for every role.
 */
export type SpecsAudience = 'staff' | 'dealer' | 'present';

const ASK: Record<SpecsAudience, string | null> = {
  staff: 'Ask the product team for exact sizes.',
  dealer: 'Ask your INDFURN salesperson for exact sizes.',
  // Facing a customer: nothing about internal desks.
  present: null,
};

export function SpecsUpdatingCard({ audience, className }: { audience: SpecsAudience; className?: string }) {
  return (
    <p className={cn('flex items-start gap-3 rounded-card border border-line bg-tint/55 px-4 py-3 text-sm text-ink-2', className)}>
      <Ruler className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
      <span>
        <span className="font-semibold text-ink">Measurements coming soon.</span> {ASK[audience]}
      </span>
    </p>
  );
}
