import { OUT_OF_STOCK } from '@/lib/specs';
import { cn } from '@/lib/utils';

/**
 * How an out-of-stock product shows itself, on the staff and the dealer app alike (`isOutOfStock` in `lib/specs.ts` decides).
 * The photo stays 100% sharp (a blurred photo reads as a slow network, not as a status); what changes is a clear, dark glass badge
 * made from the `scrim` tokens, so it holds AA contrast (`on-scrim` text at 4.5:1 and up) even over a white furniture photo.
 * No price, no customer detail: safe for every role.
 */

/** The red status dot. A decorative companion to the words, never the only signal. */
function StatusDot({ className }: { className?: string }) {
  return <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full bg-danger ring-1 ring-on-scrim/35', className)} />;
}

/**
 * Catalogue tiles (staff `ProductCard`, dealer `DealerProductCard`): a faint veil over the whole square photo and the badge dead
 * centre. The corners (brand badge, shortlist heart, reference tag, forensic mark) are all outside its centre, so nothing collides.
 * Put it inside the photo frame (`relative`, `overflow-hidden`); it never takes a touch, so the tile's link still gets the tap.
 */
export function OutOfStockCardOverlay({ className }: { className?: string }) {
  return (
    <span className={cn('pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-scrim/15 p-3', className)}>
      <span className="glass-scrim inline-flex items-center gap-1.5 rounded-full border border-on-scrim/15 px-3 py-1.5 text-[11px] font-semibold tracking-[0.02em] whitespace-nowrap text-on-scrim shadow-float sm:text-xs">
        <StatusDot />
        {OUT_OF_STOCK}
      </span>
    </span>
  );
}

/**
 * Product page: the badge over the gallery photo (top left) and at the top of the full-screen photos. `decorative` hides it from
 * screen readers where `OutOfStockNotice` already says the same thing on the page.
 */
export function OutOfStockPill({ className, decorative = false }: { className?: string; decorative?: boolean }) {
  return (
    <span aria-hidden={decorative || undefined} className={cn('glass-scrim inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold tracking-[0.02em] whitespace-nowrap text-on-scrim shadow-float', className)}>
      <StatusDot />
      {OUT_OF_STOCK}
    </span>
  );
}

/** What the notice says unless a screen knows better: staff can quote, dealers enquire (see `ProductShowcase`). */
export const OUT_OF_STOCK_NOTE = 'You can still quote or enquire for upcoming stock';

/**
 * Product page: a quiet hairline callout next to the title and price, so the status stays clear while reading prices and the
 * specification, with the photos left sharp. Every action on the page stays open.
 */
export function OutOfStockNotice({ note = OUT_OF_STOCK_NOTE, className }: { note?: string | null; className?: string }) {
  return (
    <p className={cn('inline-flex items-start gap-2 rounded-field border border-line bg-tint/70 px-3 py-2 text-xs leading-snug font-medium text-ink-2', className)}>
      <StatusDot className="mt-[5px] ring-0" />
      <span>
        <span className="font-semibold text-ink">Currently out of stock</span>
        {note ? <> · {note}</> : null}
      </span>
    </p>
  );
}
