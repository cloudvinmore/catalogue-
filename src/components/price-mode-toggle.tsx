'use client';

import { useOptimistic, useTransition } from 'react';
import { ChevronDown, Lock } from 'lucide-react';
import { m } from 'motion/react';
import { GLIDE } from '@/components/motion/presets';
import { setPriceMode } from '@/app/(internal)/actions';
import { ActionMenu } from '@/components/ui/action-menu';
import { TRAY_FILL } from '@/components/ui/pill-styles';
import { runSafeAction } from '@/lib/net-action';
import type { PriceMode } from '@/lib/catalogue-shared';
import type { Segment } from '@/lib/customer-shared';
import { cn } from '@/lib/utils';

const OPTIONS: { mode: PriceMode; label: string; title: string }[] = [
  { mode: 'mrp', label: 'Retail', title: 'Retail price (MRP), GST included. Dealer price is not loaded at all.' },
  { mode: 'dealer', label: 'Dealer', title: 'Dealer price, GST extra, with the retail price for reference.' },
];

/**
 * "Price: Retail | Dealer": a segmented control from 768px, one compact pill with a menu on a phone. Retail = MRP only, Dealer = DP + MRP. The server re-renders with or without DP; DP is never sent "hidden".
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
        Retail price only
      </p>
    );
  }
  const locked = lockReason !== null;
  const choose = (next: PriceMode) =>
    start(async () => {
      setOptimistic(next);
      // A dropped connection leaves the switch where it was: the optimistic value ends with the transition.
      await runSafeAction(() => setPriceMode(next));
    });
  const label = OPTIONS.find((o) => o.mode === optimistic)?.label ?? OPTIONS[0].label;

  return (
    <>
      {locked ? (
        <p className="inline-flex h-11 items-center gap-1.5 rounded-full border border-line bg-tint px-3.5 text-[13px] font-semibold text-ink-2 md:hidden">
          <Lock className="size-3.5" aria-hidden /> Price: {label}
        </p>
      ) : (
        <ActionMenu
          label={`Price shown: ${label}`}
          className="md:hidden"
          trigger={{
            className: cn('press-sm inline-flex h-11 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-[13px] font-semibold whitespace-nowrap text-ink transition-opacity', pending && 'opacity-60'),
            content: (
              <>
                <span>
                  <span className="font-medium text-muted">Price:</span> {label}
                </span>
                <ChevronDown aria-hidden className="size-3.5 opacity-70" />
              </>
            ),
          }}
          items={OPTIONS.map((o) => ({ key: o.mode, label: `${o.label} price`, selected: optimistic === o.mode, onSelect: () => choose(o.mode) }))}
        />
      )}
    <div role="radiogroup" aria-label="Price shown" className={cn('hidden items-center rounded-full border border-line bg-tint/80 p-0.5 transition-opacity md:inline-flex', pending && 'opacity-80')}>
      <span aria-hidden className="pr-1 pl-3.5 text-[13px] font-medium text-muted">
        Price:
      </span>
      {OPTIONS.map((o) => (
        <button
          key={o.mode}
          type="button"
          role="radio"
          aria-checked={optimistic === o.mode}
          title={locked && o.mode === 'dealer' ? 'Dealer price is not available here.' : o.title}
          disabled={pending || (locked && o.mode === 'dealer')}
          onClick={() => choose(o.mode)}
          className={cn(
            'hit-44 relative isolate inline-flex h-10 min-w-14 items-center justify-center rounded-full px-4 text-[13px] font-semibold whitespace-nowrap transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-50',
            optimistic === o.mode ? 'text-ink' : 'text-ink-2 hover:text-ink',
          )}
        >
          {optimistic === o.mode ? <m.span layoutId="price-mode-pill" transition={GLIDE} className={TRAY_FILL} aria-hidden /> : null}
          {locked && o.mode === 'dealer' ? <Lock className="mr-1 inline size-3" aria-hidden /> : null}
          {o.label}
        </button>
      ))}
    </div>
    </>
  );
}
