import { OutOfStockCenterBadge, OutOfStockTag } from '@/components/ui/out-of-stock-tag';
import { OUT_OF_STOCK } from '@/lib/specs';
import { cn } from '@/lib/utils';

export { OutOfStockCenterBadge, OutOfStockTag };

/**
 * Out-of-stock treatment (2026-12-21, minimalist pass).
 * - Catalogue tiles ONLY (whole product out of stock): a subtle 1.75px blur under a light dark vignette (24%/38%), with the ivory
 *   `.oos-placard` Cormorant Garamond mark centred over it so the furniture stays recognizable at a glance.
 * - Product page gallery: a light, blur-free scrim and the centred mark on a near-solid band (`OutOfStockGalleryOverlay`), plus the
 *   quiet line in the info header (`OutOfStockNotice`). The full-screen lightbox stays 100% sharp (status in its top bar only,
 *   `OutOfStockLabel`).
 * Price-free and customer-free: safe for every role.
 */

/** Veil + centred mark for catalogue tiles. `pointer-events-none`, `z-10`, a size container so the mark scales with the tile. */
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

/**
 * Product page gallery: a very light scrim (no blur) and the centred mark on a near-solid band, so the furniture stays clear while
 * the words keep 7:1 or better. `pointer-events-none` (the photo still opens the full-screen view), `z-10` under the corner
 * chrome, dots and forensic mark (`z-20`). The full-screen lightbox never gets this: its photo is 100% sharp.
 */
export function OutOfStockGalleryOverlay({ label = OUT_OF_STOCK, className }: { label?: string; className?: string }) {
  return (
    <span aria-hidden className={cn('oos-veil-light oos-settle pointer-events-none absolute inset-0 z-10 flex items-center justify-center overflow-hidden @container', className)}>
      <OutOfStockCenterBadge label={label} size="gallery" />
    </span>
  );
}

/** Quiet inline status in tracked display capitals (lightbox top bar, swatch header). `scrim` tone is for dark chrome. */
export function OutOfStockLabel({
  label = OUT_OF_STOCK,
  tone = 'ink',
  className,
}: {
  label?: string;
  tone?: 'ink' | 'scrim';
  className?: string;
}) {
  return (
    <span
      className={cn(
        'face-editorial inline-flex items-center text-[13px] leading-none font-bold tracking-[0.18em] whitespace-nowrap uppercase',
        tone === 'scrim' ? 'text-on-scrim' : 'text-ink',
        className,
      )}
    >
      {label}
    </span>
  );
}

/** Commercial actions are closed for out-of-stock items; viewing stays open. */
export const OUT_OF_STOCK_NOTE = null;
export const OUT_OF_STOCK_NOTE_DEALER = null;
export const COLOUR_OUT_OF_STOCK_TITLE = 'This colour is out of stock';
export const COLOUR_OUT_OF_STOCK_NOTE = 'Choose another colour to order';
export const COLOUR_OUT_OF_STOCK_NOTE_DEALER = 'Choose another colour to order';
export const COLOUR_OUT_OF_STOCK_TITLE_PRESENT = 'This colour is currently out of stock';
export const COLOUR_OUT_OF_STOCK_NOTE_PRESENT = null;

/**
 * Product page status line under the title: one hairline-ruled sentence, no icon, no dot. `role="status"` so a colour change
 * is announced.
 */
export function OutOfStockNotice({
  title = 'Currently out of stock',
  note = null,
  className,
}: {
  title?: string;
  note?: string | null;
  className?: string;
}) {
  return (
    <p
      role="status"
      className={cn('fade-in border-y border-line py-2.5 text-sm leading-snug text-pretty text-ink-2', className)}
    >
      <span className="face-editorial text-[15px] font-bold tracking-[0.04em] text-ink">{title}</span>
      {note ? <> · {note}</> : null}
    </p>
  );
}
