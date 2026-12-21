import { cn } from '@/lib/utils';
import type { Swatch } from '@/lib/catalogue-shared';

/**
 * Catalogue tile colour hint: up to five tiny finish dots (an out-of-stock finish is dimmed and struck) and, when a product has
 * more than one colour, a count in `tabular-nums`: "3 colours" when all can be had, "2/3 colours" when some are out, "0/3
 * colours" when none are. Colours only: no price, no code, so it is safe for every role. `soldOut` (the whole product is out)
 * dims every dot even when the per-colour flags were not set. Server-safe.
 */
export function ColourAvailability({
  swatches,
  soldOut = false,
  markFirst = false,
  className,
}: {
  swatches: readonly Swatch[];
  soldOut?: boolean;
  /** Ring the first dot in gold (the staff tile's hero finish). */
  markFirst?: boolean;
  className?: string;
}) {
  if (swatches.length === 0) return null;
  const shown = swatches.slice(0, 5);
  const extra = swatches.length - shown.length;
  const total = swatches.length;
  const out = (s: Swatch) => soldOut || Boolean(s.outOfStock);
  const inStock = swatches.filter((s) => !out(s)).length;
  const label = inStock === total ? `${total} colours` : `${inStock}/${total} colours`;
  const spoken =
    total === 1
      ? '1 colour'
      : inStock === total
        ? `${total} colours, all in stock`
        : inStock === 0
          ? `${total} colours, all out of stock`
          : `${inStock} of ${total} colours in stock`;

  return (
    <span className={cn('mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-muted', className)} role="img" aria-label={spoken}>
      <span className="flex shrink-0 items-center gap-1" aria-hidden>
        {shown.map((s, i) => (
          <span
            key={`${s.name}-${i}`}
            title={out(s) ? `${s.name} (out of stock)` : s.name}
            className={cn('relative size-3 overflow-hidden rounded-full ring-1', markFirst && i === 0 ? 'ring-gold' : 'ring-ink/25', out(s) && 'opacity-50')}
            style={{ background: s.hex ?? 'var(--tint)' }}
          >
            {out(s) ? <span className="absolute inset-0 m-auto h-[1.5px] w-4 -rotate-45 bg-ink shadow-[0_0_0_1px_var(--paper)]" /> : null}
          </span>
        ))}
        {extra > 0 ? <span className="ml-0.5 tabular-nums">+{extra}</span> : null}
      </span>
      {total > 1 ? (
        <span aria-hidden className="truncate font-medium tabular-nums">
          {label}
        </span>
      ) : null}
    </span>
  );
}
