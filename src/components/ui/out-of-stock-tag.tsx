import { OUT_OF_STOCK } from '@/lib/specs';
import { cn } from '@/lib/utils';

/**
 * Architectural matte obsidian micro-pill shared across catalogue tiles, product showcase, lightbox, and compact list rows.
 * Uses semantic tokens (`bg-ink/85 text-paper ring-on-scrim/15`) so contrast stays >= 7:1 across Default, VESLA and Wonderwud
 * themes on both light and dark furniture photography. No crimson stamp, no `Ban` icon.
 */
export function OutOfStockTag({
  label = OUT_OF_STOCK,
  blurred = false,
  className,
}: {
  /** Override for partial-colour views (e.g. `COLOUR_OUT_OF_STOCK`). */
  label?: string;
  /** Enable backdrop blur when floating over a photograph (tiles, gallery, lightbox). */
  blurred?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full bg-ink/85 px-2.5 py-1 text-[10px] leading-none font-semibold tracking-[0.14em] whitespace-nowrap text-paper uppercase ring-1 ring-on-scrim/15',
        blurred && 'shadow-contact backdrop-blur-md',
        className,
      )}
    >
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-gold" />
      {label}
    </span>
  );
}
