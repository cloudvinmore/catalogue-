import { OutOfStockCenterBadge, OutOfStockTag } from '@/components/ui/out-of-stock-tag';
import { OUT_OF_STOCK } from '@/lib/specs';

export { OutOfStockTag };

/**
 * Veil and centred mark for a catalogue tile whose whole product is out of stock: a subtle blur under a light dark vignette with
 * the ivory `.oos-placard` mark over it, so the furniture stays recognisable. `pointer-events-none`, `z-10`, a size container so
 * the mark scales with the tile. Tiles only: the product page keeps its photos clear and says "Currently unavailable" under the
 * colour name. Price-free and customer-free: safe for every role.
 */
export function OutOfStockCardOverlay({ label = OUT_OF_STOCK }: { label?: string }) {
  return (
    <span className="oos-veil pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-2 @container sm:p-3">
      <OutOfStockCenterBadge label={label} />
    </span>
  );
}
