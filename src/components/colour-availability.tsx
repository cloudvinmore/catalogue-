import { ColourSwatch } from '@/components/ui/colour-swatch';
import { cn } from '@/lib/utils';
import type { Swatch } from '@/lib/catalogue-shared';
import { isStandInColour } from '@/lib/color-presets';

/**
 * Catalogue tile colour hint: up to five finish squares (`ColourSwatch`, always the true colour, a slash on an unavailable one)
 * and, when a product has more than one colour, the total in `tabular-nums` ("3 colours", or "2 of 4 colours available" when some are out). A wholly out-of-stock product also
 * gets the photo overlay from its card. Colours only: no price, no code, so it is safe for every role. Server-safe.
 */
export function ColourAvailability({
  swatches,
  className,
}: {
  swatches: readonly Swatch[];
  className?: string;
}) {
  if (swatches.length === 0 || (swatches.length === 1 && isStandInColour(swatches[0].hex, swatches[0].name))) return null;
  const total = swatches.length;
  const gone = swatches.filter((s) => s.outOfStock).length;
  const partial = gone > 0 && gone < total;
  // The words need the room when only some colours can be had.
  const shown = swatches.slice(0, partial ? 4 : 5);
  const extra = total - shown.length;
  const spoken = `${total === 1 ? '1 colour' : `${total} colours`}${gone ? `, ${gone} out of stock` : ''}`;

  return (
    <span className={cn('mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted', className)} role="img" aria-label={spoken}>
      <span className="flex shrink-0 items-center gap-1" aria-hidden>
        {shown.map((s, i) => (
          <span key={`${s.name}-${i}`} title={s.outOfStock ? `${s.name}, out of stock` : s.name} className="flex">
            <ColourSwatch hex={s.hex} name={s.name} unavailable={s.outOfStock} />
          </span>
        ))}
        {extra > 0 ? <span className="ml-0.5 tabular-nums">+{extra}</span> : null}
      </span>
      {total > 1 ? (
        <span aria-hidden className="truncate font-medium tabular-nums">
          {partial ? (
            <>
              {total - gone} of {total} <span className="max-sm:hidden">colours </span>available
            </>
          ) : (
            `${total} colours`
          )}
        </span>
      ) : null}
    </span>
  );
}
