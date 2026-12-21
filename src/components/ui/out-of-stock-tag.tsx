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
 * Dead-center luxury showroom plaque rendered inside full-image out-of-stock scrim overlays
 * on catalogue tiles (`size="compact"`), product detail galleries, and the full-screen lightbox (`size="default"`).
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
        'inline-flex max-w-full items-center justify-center rounded-full border border-on-scrim/25 bg-[color-mix(in_srgb,var(--ink)_88%,transparent)] leading-none font-semibold whitespace-nowrap text-on-scrim uppercase shadow-float backdrop-blur-md',
        compact
          ? 'gap-1.5 px-2.5 py-1.5 text-[10px] tracking-[0.12em] sm:gap-2 sm:px-3.5 sm:py-1.5 sm:text-[11px] sm:tracking-[0.14em]'
          : 'gap-2 px-3.5 py-1.5 text-[11px] tracking-[0.14em] sm:px-4 sm:py-2 sm:text-xs',
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          'shrink-0 rounded-full bg-danger ring-2 ring-on-scrim/35',
          compact ? 'size-1.5 sm:size-2' : 'size-2',
        )}
      />
      <span>{label}</span>
    </span>
  );
}
