import { OUT_OF_STOCK } from '@/lib/specs';
import { cn } from '@/lib/utils';

/**
 * Quiet monochrome pill used inline inside cart rows, demand lists and pickers.
 * Sentence case, hairline neutral border, high contrast across Default, VESLA and Wonderwud themes.
 */
export function OutOfStockTag({
  label = OUT_OF_STOCK,
  blurred = false,
  className,
}: {
  label?: string;
  /** Use frosted alabaster elevation when floating over a photograph. */
  blurred?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full text-[11px] leading-none font-medium tracking-[0.02em] whitespace-nowrap',
        blurred
          ? 'oos-placard px-3 py-1.5'
          : 'border border-line-strong bg-tint/75 px-2.5 py-1 text-ink-2',
        className,
      )}
    >
      {label}
    </span>
  );
}

/**
 * Quiet architectural alabaster pill anchored on the product detail gallery stage when the product or selected colour is
 * out of stock. Zero red shadow, zero blur over the furniture photo itself.
 */
export function OutOfStockPill({ label = OUT_OF_STOCK, className }: { label?: string; className?: string }) {
  return (
    <span
      className={cn(
        'oos-placard inline-flex items-center rounded-full px-3 py-1.5 text-[12px] leading-none font-medium tracking-[0.02em] whitespace-nowrap',
        className,
      )}
    >
      {label}
    </span>
  );
}

/**
 * Centred architectural pill inside the soft alabaster out-of-stock veil (`OutOfStockCardOverlay`) on catalogue tiles.
 * Scales smoothly with tile width (`cqw`) so it stays balanced and unobstructed from 2-up 375px phones to 1280px desktops.
 */
export function OutOfStockCenterBadge({ label = OUT_OF_STOCK }: { label?: string }) {
  return (
    <span className="oos-placard inline-flex max-w-full items-center justify-center rounded-full px-[clamp(0.625rem,5cqw,0.875rem)] py-[clamp(0.3125rem,2.8cqw,0.4375rem)] text-[length:clamp(11px,6.8cqw,12px)] leading-none font-medium tracking-[0.02em] whitespace-nowrap">
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
}
