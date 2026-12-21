import { OutOfStockTag } from '@/components/ui/out-of-stock-tag';
import { OUT_OF_STOCK } from '@/lib/specs';
import { cn } from '@/lib/utils';

export { OutOfStockTag };

/**
 * How an out-of-stock product or colour shows itself, on the staff and dealer apps alike (`isOutOfStock` / `stockSummary` in `lib/specs.ts`).
 * The photo stays 100% sharp (never blurred): a whisper-soft editorial desaturation (`saturate-[0.3] opacity-90` on photos)
 * paired with the architectural matte obsidian `OutOfStockTag` (`bg-ink/85 text-paper ring-on-scrim/15` + calm gold dot).
 * No crimson stamp, no `Ban` icon. Contrast holds >= 7:1 across Default, VESLA and Wonderwud.
 * Price-free and customer-free: safe for every role.
 */

/**
 * Catalogue tiles (staff `ProductCard`, dealer `DealerProductCard`): positioned quietly at the bottom-left so it never sits
 * over the centre of the furniture or collides with `BrandBadge` (top-left), `ShortlistToggle` (top-right), or `RefTag` (bottom-right).
 * Never takes a touch, so the tile's link still gets the tap.
 */
export function OutOfStockCardOverlay({ label = OUT_OF_STOCK, className }: { label?: string; className?: string }) {
  return (
    <span className={cn('pointer-events-none absolute inset-0 z-10 flex items-end justify-start bg-scrim/[0.04] p-2.5', className)}>
      <OutOfStockTag label={label} blurred />
    </span>
  );
}

/**
 * Product page: the micro-pill over the gallery photo (top left) and at the top bar of the full-screen lightbox. `decorative`
 * hides it from screen readers where `OutOfStockNotice` already states the status on the page.
 */
export function OutOfStockPill({ label = OUT_OF_STOCK, className, decorative = false }: { label?: string; className?: string; decorative?: boolean }) {
  return (
    <span aria-hidden={decorative || undefined} className={className}>
      <OutOfStockTag label={label} blurred />
    </span>
  );
}

/** Calm reference-only line under the product page heading (staff and dealer). */
export const OUT_OF_STOCK_NOTE = 'Available for reference only.';
export const OUT_OF_STOCK_NOTE_DEALER = 'Available for reference only.';

/**
 * Product page: a calm gallery-grade hairline callout next to the title, keeping the editorial tone quiet while photos stay sharp.
 * Used for both full-product OOS and partial-colour OOS.
 */
export function OutOfStockNotice({
  title = 'Currently out of stock',
  note = OUT_OF_STOCK_NOTE,
  className,
}: {
  title?: string;
  note?: string | null;
  className?: string;
}) {
  return (
    <p className={cn('inline-flex items-center gap-2.5 rounded-field border border-line bg-tint/70 px-4 py-3 text-sm leading-snug text-ink-2', className)}>
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-gold" />
      <span>
        <span className="font-medium text-ink">{title}</span>
        {note ? <> · {note}</> : null}
      </span>
    </p>
  );
}

