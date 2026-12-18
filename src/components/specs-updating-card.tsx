import { Clock3 } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Shown on a product page in place of the specification table while the product has no details yet (`hasDetailedSpecs` in
 * `lib/specs.ts` decides, and flips by itself once a description or any spec is saved). Calm, no alarm colour: the photos, colours,
 * availability and prices are real; only the measurements, materials and packing are still being written up.
 *
 * `audience` only changes who to ask. No price, customer detail or stock figure here, so it is safe for every role.
 */
export type SpecsAudience = 'staff' | 'dealer' | 'present';

const BODY: Record<SpecsAudience, string> = {
  staff: 'Dimensions, materials and packing details for this product are currently being updated. Check with the product desk if a buyer needs exact measurements today.',
  dealer: 'Dimensions, materials and packing details for this product are currently being updated. Contact your INDFURN salesperson if you need exact measurements today.',
  // Facing a customer: nothing about internal desks.
  present: 'Detailed specifications for this piece are currently being updated.',
};

export function SpecsUpdatingCard({ audience, className }: { audience: SpecsAudience; className?: string }) {
  return (
    <div className={cn('flex items-start gap-3 rounded-panel border border-line bg-tint/55 p-4 sm:p-5', className)}>
      <Clock3 className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-ink">Product specifications are being updated</h3>
        <p className="mt-1 max-w-[52ch] text-sm leading-relaxed text-ink-2">{BODY[audience]}</p>
      </div>
    </div>
  );
}
