import { OUT_OF_STOCK } from '@/lib/specs';
import { cn } from '@/lib/utils';

/**
 * High-contrast hairline label used inline inside cart rows and pickers.
 * Uses semantic tokens (`--ink`, `--danger`) so contrast stays >= 11:1 across Default, VESLA and Wonderwud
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
        'face-editorial inline-flex items-center border-y border-ink/30 py-0.5 text-[11px] leading-none font-bold tracking-[0.16em] whitespace-nowrap text-ink uppercase',
        blurred && 'backdrop-blur-md',
        className,
      )}
    >
      {label}
    </span>
  );
}

/**
 * Dead-center placard inside the full-frame out-of-stock veil (`OutOfStockCardOverlay`). Set in Cormorant Garamond (`face-editorial`,
 * pinned: it never follows the VESLA / Wonderwud display faces), bold, tracked capitals on an ivory `--surface` placard (`.oos-placard`) with crimson `--danger` rules above and below;
 * the lettering is `--danger` mixed into `--ink` (about 11:1 on the placard) in every palette, and the placard stands clear of the dark veil. A thick deep-crimson shadow (`.oos-placard`, globals.css) wraps all four sides. `compact` (catalogue tiles) scales its type with the tile's width
 * (`cqw` of the overlay, which is a size container), so `OUT OF STOCK` never wraps or meets a corner on a 2-up 375px phone.
 * No dot, no pill. The placard settles in only inside an `.oos-settle` parent, and never under reduced motion.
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
    // Ivory museum placard: crimson rules above and below, deep crimson-ink Cormorant capitals. No pill, no dot.
    <span
      className={cn(
        'oos-placard face-editorial inline-flex max-w-full items-center justify-center leading-none font-bold whitespace-nowrap uppercase',
        compact
          ? 'px-[clamp(0.25rem,3cqw,0.625rem)] py-[clamp(0.3125rem,3cqw,0.5rem)] text-[length:clamp(11px,7.4cqw,14px)] tracking-[0.12em]'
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
