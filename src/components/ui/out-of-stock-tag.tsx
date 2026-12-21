import { OUT_OF_STOCK } from '@/lib/specs';
import { cn } from '@/lib/utils';

/**
 * High-contrast obsidian plaque used inline inside cart rows and pickers.
 * Uses semantic tokens (`--ink`, `--on-scrim`, `--danger`) so contrast stays >= 11:1 across Default, VESLA and Wonderwud
 * themes on light and dark backgrounds.
 */
export function OutOfStockTag({
  label = OUT_OF_STOCK,
  blurred = false,
  className,
}: {
  /** Override for partial-colour views (e.g. `COLOUR_OUT_OF_STOCK`). */
  label?: string;
  /** Enable backdrop blur when floating over a photograph. */
  blurred?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'font-display inline-flex items-center border-y border-ink/30 py-0.5 text-[11px] leading-none font-bold tracking-[0.16em] whitespace-nowrap text-ink uppercase',
        blurred && 'backdrop-blur-md',
        className,
      )}
    >
      {label}
    </span>
  );
}

/**
 * Dead-center plaque inside the full-frame out-of-stock veil (`OutOfStockCardOverlay`). Set in the display face (Cormorant
 * Garamond, bold, tracked capitals) on a hairline obsidian pill with a soft inner highlight and a crimson status dot; text is
 * `on-scrim` on `ink` (about 16:1) in every palette. `compact` (catalogue tiles) scales its type with the tile's width
 * (`cqw` of the overlay, which is a size container), so `OUT OF STOCK` never wraps or meets a corner on a 2-up 375px phone.
 * The dot's ring only breathes inside an `.oos-settle` parent (detail and full-screen photos), and never under reduced motion.
 */
export function OutOfStockCenterBadge({
  label = OUT_OF_STOCK,
  size = 'default',
  className,
}: {
  label?: string;
  /** `compact` keeps `OUT OF STOCK` breathing cleanly inside 2-up 375px phone cards. */
  size?: 'compact' | 'default' | 'gallery';
  className?: string;
}) {
  const compact = size === 'compact';
  const gallery = size === 'gallery';
  return (
    // Bare tracked capitals between two hairlines: no pill, no dot. `gallery` (product page photo) sits on a near-solid band.
    <span
      className={cn(
        'font-display inline-flex max-w-full items-center justify-center border-y border-on-scrim/40 leading-none font-bold whitespace-nowrap text-on-scrim uppercase',
        gallery ? 'oos-band' : 'oos-plaque',
        compact
          ? 'px-[clamp(0.25rem,3cqw,0.625rem)] py-[clamp(0.3125rem,3cqw,0.5rem)] text-[length:clamp(11px,7.4cqw,14px)] tracking-[0.14em]'
          : gallery
            ? 'px-[clamp(0.75rem,4cqw,1.25rem)] py-[clamp(0.5rem,3cqw,0.75rem)] text-[length:clamp(13px,4.4cqw,18px)] tracking-[0.18em]'
            : 'px-3 py-2.5 text-[15px] tracking-[0.2em] sm:px-4 sm:text-[17px]',
        className,
      )}
    >
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
}
