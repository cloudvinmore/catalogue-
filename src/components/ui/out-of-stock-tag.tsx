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
        'inline-flex items-center gap-1.5 rounded-full border border-on-scrim/25 bg-[color-mix(in_srgb,var(--ink)_88%,transparent)] px-2.5 py-1 text-[10px] leading-none font-semibold tracking-[0.14em] whitespace-nowrap text-on-scrim uppercase',
        blurred && 'shadow-float backdrop-blur-md',
        className,
      )}
    >
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-danger ring-1 ring-on-scrim/35" />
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
  size?: 'compact' | 'default';
  className?: string;
}) {
  const compact = size === 'compact';
  return (
    <span
      className={cn(
        'oos-plaque font-display inline-flex max-w-full items-center justify-center rounded-full border border-on-scrim/20 leading-none font-bold whitespace-nowrap text-on-scrim uppercase',
        compact
          ? 'gap-1.5 px-[clamp(0.5rem,5cqw,0.875rem)] py-[clamp(0.3125rem,3cqw,0.5rem)] text-[length:clamp(11px,7.4cqw,14px)] tracking-[0.12em]'
          : 'gap-2.5 px-4 py-2 text-[15px] tracking-[0.16em] sm:px-5 sm:py-2.5 sm:text-[17px]',
        className,
      )}
    >
      <span aria-hidden className={cn('oos-dot shrink-0 rounded-full ring-1 ring-on-scrim/30', compact ? 'size-1.5' : 'size-2')} />
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
}
