import { OutOfStockCenterBadge, OutOfStockTag } from '@/components/ui/out-of-stock-tag';
import { OUT_OF_STOCK } from '@/lib/specs';
import { cn } from '@/lib/utils';

export { OutOfStockCenterBadge, OutOfStockTag };

/**
 * Centered luxury showroom treatment for out-of-stock products and colour variants across staff and dealer apps.
 * Underlying photos remain 100% sharp and in full natural colour under an even translucent scrim veil, with the high-contrast
 * `OutOfStockCenterBadge` dead-center (`>= 11:1` contrast over white, mid-tone, and dark photography across Default, VESLA
 * and Wonderwud themes). Price-free and customer-free: safe for every role.
 */

/**
 * Full-image architectural scrim + dead-center plaque for catalogue tiles (`size="compact"`), product detail galleries,
 * and the maximized lightbox (`size="default"`). Uses `pointer-events-none` at `z-10` so card links, pinch-zoom, pan, swipe,
 * and `z-20` corner badges/watermarks stay crisp and unobstructed.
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
        'pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-[color-mix(in_srgb,var(--scrim)_38%,transparent)]',
        size === 'compact' ? 'p-2 sm:p-3' : 'p-3 sm:p-4',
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

