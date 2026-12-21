import { OutOfStockCenterBadge, OutOfStockTag } from '@/components/ui/out-of-stock-tag';
import { OUT_OF_STOCK } from '@/lib/specs';
import { cn } from '@/lib/utils';

export { OutOfStockCenterBadge, OutOfStockTag };

/**
 * Out-of-stock treatment (2026-12-21, minimalist pass).
 * - Catalogue tiles ONLY (whole product out of stock): a light 4.5px blur under a soft dark vignette, with a bare Cormorant
 *   Garamond mark between two hairlines. No pill, no dot.
 * - Product page, gallery and full-screen photos stay 100% sharp: the status is a quiet typographic line in the info header
 *   (`OutOfStockNotice`) and in the lightbox top bar (`OutOfStockLabel`), never over the furniture.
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
        'font-display inline-flex items-center text-[13px] leading-none font-bold tracking-[0.18em] whitespace-nowrap uppercase',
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
      <span className="font-display text-[15px] font-bold tracking-[0.04em] text-ink">{title}</span>
      {note ? <> · {note}</> : null}
    </p>
  );
}
