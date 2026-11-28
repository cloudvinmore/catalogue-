'use client';

import { useOptimistic, useTransition } from 'react';
import { setPriceMode } from '@/app/(internal)/actions';
import type { PriceMode } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

const OPTIONS: { mode: PriceMode; label: string; title: string }[] = [
  { mode: 'mrp', label: 'Customer', title: 'Customer view: shows MRP only. Dealer price is not loaded at all.' },
  { mode: 'dealer', label: 'Dealer', title: 'Dealer view: shows dealer price (DP) with the MRP for reference.' },
];

/** Segmented control. The server re-renders with or without DP; DP is never sent "hidden". */
export function PriceModeToggle({ mode }: { mode: PriceMode }) {
  const [pending, start] = useTransition();
  const [optimistic, setOptimistic] = useOptimistic(mode);

  return (
    <div role="radiogroup" aria-label="Price view" className={cn('flex rounded-full bg-ink/6 p-0.5', pending && 'opacity-70')}>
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
          className={cn('rounded-full px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap text-muted transition-colors', optimistic === o.mode && 'bg-ink text-white')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
