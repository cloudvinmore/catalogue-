'use client';

import { useOptimistic, useTransition } from 'react';
import { setPriceMode } from '@/app/(internal)/actions';
import type { PriceMode } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

const OPTIONS: { mode: PriceMode; label: string; title: string }[] = [
  { mode: 'mrp', label: 'MRP only', title: 'Customer view: dealer price is not loaded' },
  { mode: 'dealer', label: 'DP + MRP', title: 'Dealer view: shows dealer price' },
];

/** Segmented control. The server re-renders with or without DP; DP is never sent "hidden". */
export function PriceModeToggle({ mode }: { mode: PriceMode }) {
  const [pending, start] = useTransition();
  const [optimistic, setOptimistic] = useOptimistic(mode);

  return (
    <div role="radiogroup" aria-label="Price view" className={cn('flex rounded-md bg-white/10 p-0.5', pending && 'opacity-70')}>
      {OPTIONS.map((o) => (
        <button
          key={o.mode}
          type="button"
          role="radio"
          aria-checked={optimistic === o.mode}
          title={o.title}
          disabled={pending}
          onClick={() =>
            start(async () => {
              setOptimistic(o.mode);
              await setPriceMode(o.mode);
            })
          }
          className={cn(
            'rounded px-2.5 py-1 text-xs font-semibold text-white/75 transition-colors',
            optimistic === o.mode && (o.mode === 'dealer' ? 'bg-accent text-ink' : 'bg-white text-ink'),
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
