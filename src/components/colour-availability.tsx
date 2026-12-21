import { cn } from '@/lib/utils';
import type { Swatch } from '@/lib/catalogue-shared';

/**
 * Catalogue tile colour hint: up to five clean finish dots (always the true colour, no strike or dimming) and, when a product has
 * more than one colour, the total in `tabular-nums` ("3 colours"). Which colours are out of stock is deliberately NOT shown on a
 * tile: that appears only on the product page. A wholly out-of-stock product still gets the photo overlay from its card.
 * Colours only: no price, no code, so it is safe for every role. Server-safe.
 */
export function ColourAvailability({
  swatches,
  markFirst = false,
  className,
}: {
  swatches: readonly Swatch[];
  /** Ring the first dot in gold (the staff tile's hero finish). */
  markFirst?: boolean;
  className?: string;
}) {
  if (swatches.length === 0) return null;
  const shown = swatches.slice(0, 5);
  const extra = swatches.length - shown.length;
  const total = swatches.length;
  const spoken = total === 1 ? '1 colour' : `${total} colours`;

  return (
    <span className={cn('mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-muted', className)} role="img" aria-label={spoken}>
      <span className="flex shrink-0 items-center gap-1" aria-hidden>
        {shown.map((s, i) => (
          <span
            key={`${s.name}-${i}`}
            title={s.name}
            className={cn('size-3 rounded-full ring-1', markFirst && i === 0 ? 'ring-gold' : 'ring-ink/25')}
            style={{ background: s.hex ?? 'var(--tint)' }}
          />
        ))}
        {extra > 0 ? <span className="ml-0.5 tabular-nums">+{extra}</span> : null}
      </span>
      {total > 1 ? (
        <span aria-hidden className="truncate font-medium tabular-nums">
          {total} colours
        </span>
      ) : null}
    </span>
  );
}
