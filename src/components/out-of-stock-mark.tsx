import { OutOfStockCenterBadge, OutOfStockTag } from '@/components/ui/out-of-stock-tag';
import { OUT_OF_STOCK } from '@/lib/specs';

export { OutOfStockTag };

/**
 * Veil and monochrome alabaster pill (top left, clear of the dock and the shortlist button) for a catalogue tile whose whole product is out of stock. Keeps furniture silhouettes
 * sharp and dignified without dark wash, blur haze or red shadow. `pointer-events-none`, `z-10`, size container so the pill
 * scales cleanly with tile width and never collides with corner chrome (`PhotoMark`, `Ref ·`, shortlist / wishlist at `z-20`).
 * Price-free and customer-free: safe for every role.
 */
export function OutOfStockCardOverlay({ label = OUT_OF_STOCK }: { label?: string }) {
  return (
    <span className="oos-veil pointer-events-none absolute inset-0 z-10 flex items-start justify-start p-2.5 @container">
      <OutOfStockCenterBadge label={label} />
    </span>
  );
}
