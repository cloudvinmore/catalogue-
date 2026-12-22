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
 * pinned: it never follows the VESLA / Wonderwud display faces), bold, tracked capitals on an ivory `--surface` placard
 * (`.oos-placard`) with crimson `--danger` rules above and below; the lettering is `--danger` mixed into `--ink` (about 11:1 on the
 * placard) in every palette. It scales its type with the tile's width (`cqw` of the overlay, which is a size container), so
 * `OUT OF STOCK` never wraps or meets a corner on a 2-up 375px phone. No dot, no pill.
 */
export function OutOfStockCenterBadge({ label = OUT_OF_STOCK }: { label?: string }) {
  return (
    <span className="oos-placard face-editorial inline-flex max-w-full items-center justify-center px-[clamp(0.25rem,3cqw,0.625rem)] py-[clamp(0.3125rem,3cqw,0.5rem)] text-[length:clamp(11px,7.4cqw,14px)] leading-none font-bold tracking-[0.12em] whitespace-nowrap uppercase">
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
}
