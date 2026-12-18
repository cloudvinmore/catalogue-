'use client';

import { useOptimistic, useTransition } from 'react';
import { Lock } from 'lucide-react';
import { m } from 'motion/react';
import { GLIDE } from '@/components/motion/presets';
import { setPriceMode } from '@/app/(internal)/actions';
import { runSafeAction } from '@/lib/net-action';
import type { PriceMode } from '@/lib/catalogue-shared';
import { SEGMENT_SHORT, type Segment } from '@/lib/customer-shared';
import { cn } from '@/lib/utils';

const OPTIONS: { mode: PriceMode; label: string; title: string }[] = [
  { mode: 'mrp', label: 'D2C', title: 'D2C view: shows MRP only. Dealer price is not loaded at all.' },
  { mode: 'dealer', label: 'B2B', title: 'B2B view: shows dealer price (DP) with the MRP for reference.' },
];

/**
 * Segmented control (D2C = MRP only, B2B = DP + MRP). The server re-renders with or without DP; DP is never sent "hidden".
 * The fill glides to the tapped side at once (optimistic) while the server re-renders the prices.
 */
export function PriceModeToggle({ mode, lockReason = null, segment }: { mode: PriceMode; lockReason?: 'segment' | 'no_dp' | 'present' | null; segment?: Segment }) {
  const [pending, start] = useTransition();
  const [optimistic, setOptimistic] = useOptimistic(mode);

  // Retail and architect visits have nothing to switch: say so instead of showing a disabled control.
  if (lockReason === 'segment' && segment) {
    return (
      <p role="status" className="inline-flex h-10 items-center gap-1.5 rounded-full border border-line bg-tint px-4 text-xs font-semibold text-ink-2">
        <Lock className="size-3" aria-hidden />
        {`${SEGMENT_SHORT[segment]} · MRP only`}
      </p>
    );
  }
  const locked = lockReason !== null;

  return (
    <div role="radiogroup" aria-label="Price view" className={cn('inline-flex rounded-full border border-line bg-surface p-0.5 transition-opacity', pending && 'opacity-80')}>
      {OPTIONS.map((o) => (
        <button
          key={o.mode}
          type="button"
          role="radio"
          aria-checked={optimistic === o.mode}
          title={locked && o.mode === 'dealer' ? 'Dealer price is not available here.' : o.title}
          disabled={pending || (locked && o.mode === 'dealer')}
          onClick={() =>
            start(async () => {
              setOptimistic(o.mode);
              // A dropped connection leaves the switch where it was: the optimistic value ends with the transition.
              await runSafeAction(() => setPriceMode(o.mode));
            })
          }
          className={cn(
            'hit-44 relative isolate inline-flex h-10 min-w-14 items-center justify-center rounded-full px-4 text-xs font-semibold tracking-[0.1em] whitespace-nowrap transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-50',
            optimistic === o.mode ? 'text-on-primary' : 'text-ink-2 hover:text-ink',
          )}
        >
          {optimistic === o.mode ? <m.span layoutId="price-mode-pill" transition={GLIDE} className="absolute inset-0 -z-10 rounded-full bg-primary" aria-hidden /> : null}
          {locked && o.mode === 'dealer' ? <Lock className="mr-1 inline size-3" aria-hidden /> : null}
          {o.label}
        </button>
      ))}
    </div>
  );
}
