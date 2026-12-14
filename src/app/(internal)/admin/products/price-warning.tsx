'use client';

import { useWatch } from 'react-hook-form';

/** A leaf of its own, so typing a price re-renders this line and nothing else. Saving refuses the same two cases. */
export function PriceWarning({ mrp = 'mrp_price', dp = 'dp_price' }: { mrp?: string; dp?: string }) {
  const [m, d] = useWatch({ name: [mrp, dp] }) as [number | undefined, number | undefined];
  const zero = [m, d].some((n) => typeof n === 'number' && Number.isFinite(n) && n <= 0);
  const over = typeof m === 'number' && typeof d === 'number' && m > 0 && d > m;
  return (
    <p role="status" className="text-[13px] text-danger empty:hidden">
      {zero ? 'A price has to be above ₹0.' : over ? 'DP is above MRP. Check both prices.' : null}
    </p>
  );
}
