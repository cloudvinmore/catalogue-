'use client';

import { useOptimistic, useTransition } from 'react';
import { Lock } from 'lucide-react';
import { setPriceMode } from '@/app/(internal)/actions';
import type { PriceMode } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

const OPTIONS: { mode: PriceMode; label: string; title: string }[] = [
  { mode: 'mrp', label: 'D2C', title: 'D2C view: shows MRP only. Dealer price is not loaded at all.' },
  { mode: 'dealer', label: 'B2B', title: 'B2B view: shows dealer price (DP) with the MRP for reference.' },
];

/** Segmented control (D2C = MRP only, B2B = DP + MRP). The server re-renders with or without DP; DP is never sent "hidden". */
export function PriceModeToggle({ mode, locked = false }: { mode: PriceMode; locked?: boolean }) {
  const [pending, start] = useTransition();
  const [optimistic, setOptimistic] = useOptimistic(mode);

  return (
    <div role="radiogroup" aria-label="Price view" className={cn('flex rounded-full border border-line bg-tint/70 p-[3px]', pending && 'opacity-70')}>
      {OPTIONS.map((o) => (
        <button
          key={o.mode}
          type="button"
          role="radio"
          aria-checked={optimistic === o.mode}
          title={locked && o.mode === 'dealer' ? 'Dealer price is never shown to retail buyers or architects.' : o.title}
          disabled={pending || (locked && o.mode === 'dealer')}
          onClick={() =>
            start(async () => {
              setOptimistic(o.mode);
              await setPriceMode(o.mode);
            })
          }
          className={cn(
            'min-w-12 rounded-full px-3.5 py-1.5 text-[11px] font-semibold tracking-[0.14em] whitespace-nowrap text-muted transition-colors duration-200 hover:text-ink disabled:cursor-not-allowed disabled:opacity-60',
            optimistic === o.mode && 'bg-surface text-ink shadow-[0_1px_2px_color-mix(in_srgb,var(--ink)_12%,transparent),0_0_0_1px_var(--line)]',
          )}
        >
          {locked && o.mode === 'dealer' ? <Lock className="mr-1 inline size-3" aria-hidden /> : null}
          {o.label}
        </button>
      ))}
    </div>
  );
}
