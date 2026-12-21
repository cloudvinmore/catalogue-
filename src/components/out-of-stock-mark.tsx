import { OutOfStockCenterBadge, OutOfStockTag } from '@/components/ui/out-of-stock-tag';
import { OUT_OF_STOCK } from '@/lib/specs';
import { cn } from '@/lib/utils';

export { OutOfStockCenterBadge, OutOfStockTag };

/**
 * Dark-blur showroom treatment for out-of-stock products and colour variants across the staff and dealer apps (2026-12-21).
 * The whole photo sits behind a softly blurred, vignetted dark veil (`.oos-veil`: furniture still reads as a shape, the frame
 * edge never bleeds light) with the high-contrast `OutOfStockCenterBadge` dead-center (`>= 7:1`, in practice about 16:1, over
 * every photo in Default, VESLA and Wonderwud). Price-free and customer-free: safe for every role.
 */

/**
 * Full-frame veil + dead-center plaque for catalogue tiles (`size="compact"`, static: tiles repeat hundreds of times), product
 * detail galleries and the maximized lightbox (`size="default"`, settles in once and breathes the status dot; reduced motion
 * keeps it still). The wrapper is `pointer-events-none` at `z-10` and a size container (the compact plaque scales with it), so
 * card links, pinch-zoom, pan, swipe and the `z-20` corner chrome (brand badge, heart, ref tag, forensic mark, gallery dots)
 * stay crisp and unobstructed above the blur. Server-safe: CSS only, no client code.
 */
export function OutOfStockCardOverlay({
  label = OUT_OF_STOCK,
  size = 'compact',
  decorative = false,
  className,
}: {
  label?: string;
  size?: 'compact' | 'default';
  decorative?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden={decorative || undefined}
      className={cn(
        'oos-veil pointer-events-none absolute inset-0 z-10 flex items-center justify-center @container',
        size === 'compact' ? 'p-2 sm:p-3' : 'oos-settle p-3 sm:p-4',
        className,
      )}
    >
      <OutOfStockCenterBadge label={label} size={size} />
    </span>
  );
}

/** Standalone floating pill helper (kept for compact overlays outside full-image scrim frames). */
export function OutOfStockPill({ label = OUT_OF_STOCK, className, decorative = false }: { label?: string; className?: string; decorative?: boolean }) {
  return (
    <span aria-hidden={decorative || undefined} className={className}>
      <OutOfStockTag label={label} blurred />
    </span>
  );
}

/** Advance-order wording for the 2-6 day restock workflow across staff, dealer, and customer-facing views. */
export const OUT_OF_STOCK_NOTE = 'You can still shortlist or quote for upcoming stock.';
export const OUT_OF_STOCK_NOTE_DEALER = 'You can still enquire for upcoming stock.';
export const COLOUR_OUT_OF_STOCK_NOTE = 'You can still quote for upcoming stock or pick another colour.';
export const COLOUR_OUT_OF_STOCK_NOTE_DEALER = 'You can still enquire for upcoming stock or pick another colour.';
export const COLOUR_OUT_OF_STOCK_NOTE_PRESENT = 'Other colours are available.';

/**
 * Product page: a calm gallery-grade hairline callout below the title/price informing staff or dealers
 * that the item or selected colour is out of stock while keeping advance orders and enquiries open.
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
    <p className={cn('inline-flex items-center gap-2.5 rounded-field border border-line bg-tint/75 px-4 py-3 text-sm leading-snug text-pretty text-ink-2', className)}>
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-danger ring-2 ring-danger/20" />
      <span>
        <span className="font-medium text-ink">{title}</span>
        {note ? <> · {note}</> : null}
      </span>
    </p>
  );
}

