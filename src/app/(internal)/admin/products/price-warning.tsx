'use client';

import { useWatch } from 'react-hook-form';
import { formatRupees, marginIsNegative } from '@/lib/money';

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** The line under a price pair: refused cases first, then the margin flag (DP + GST above MRP), which never blocks a save. */
export function marginWarning(mrp: unknown, dp: unknown, gst: unknown): string | null {
  const zero = [mrp, dp].some((n) => finite(n) && n <= 0);
  if (zero) return 'A price has to be above ₹0.';
  if (finite(mrp) && finite(dp) && mrp > 0 && dp > mrp) return 'DP is above MRP. Check both prices.';
  if (finite(mrp) && finite(dp) && finite(gst) && mrp > 0 && dp > 0 && marginIsNegative(dp, mrp, gst)) {
    return `Check margin: DP + GST is ${formatRupees(Math.round(dp * (1 + gst / 100) * 100) / 100)}, above the MRP.`;
  }
  return null;
}

/** A leaf of its own, so typing a price re-renders this line and nothing else. Saving refuses the first two cases. */
export function PriceWarning({ mrp = 'mrp_price', dp = 'dp_price', gst = 'gst_rate' }: { mrp?: string; dp?: string; gst?: string }) {
  const [m, d, g] = useWatch({ name: [mrp, dp, gst] }) as [unknown, unknown, unknown];
  return (
    <p role="status" className="text-[13px] text-danger empty:hidden">
      {marginWarning(m, d, Number(g))}
    </p>
  );
}
