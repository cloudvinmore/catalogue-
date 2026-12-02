import Link from 'next/link';
import { ArrowUpRight, ImageOff } from 'lucide-react';
import { formatBrandLabel, type CatalogueCard } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';

/**
 * Borderless warm-stone gallery tile: photo first (`rounded-[22px] bg-tint`), clean name + price row below,
 * tiny finish dots and brand micro-label only when browsing all brands. Renders ZERO price markup for Warehouse.
 */
export function ProductCard({ card, eager = false, showBrand = false }: { card: CatalogueCard; eager?: boolean; showBrand?: boolean }) {
  const shown = card.swatches.slice(0, 5);
  const extra = card.swatches.length - shown.length;
  const price = card.price;

  return (
    <Link href={`/products/${card.id}`} className="group flex w-full flex-col [contain-intrinsic-size:auto_360px] [content-visibility:auto]">
      <span className="relative block aspect-[4/5] overflow-hidden rounded-[22px] bg-tint ring-1 ring-transparent transition-all duration-300 group-hover:ring-gold/40">
        {card.heroUrl ? (
          <img
            src={card.heroUrl}
            alt={card.name}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            className="size-full object-cover object-[50%_72%] transition-transform duration-500 ease-[var(--ease-out)] group-hover:scale-[1.03]"
          />
        ) : (
          <span className="flex size-full items-center justify-center text-muted">
            <ImageOff className="size-6" strokeWidth={1.5} aria-label="No photo yet" />
          </span>
        )}
        <span
          aria-hidden
          className="absolute right-3 bottom-3 flex size-8 items-center justify-center rounded-full border border-line bg-surface/90 text-ink transition-colors duration-200 group-hover:border-primary group-hover:bg-primary group-hover:text-on-primary"
        >
          <ArrowUpRight className="size-4" strokeWidth={1.7} />
        </span>
      </span>

      <span className="flex flex-1 flex-col gap-1 px-1 pt-3">
        <span className="flex items-baseline justify-between gap-2">
          <span className="line-clamp-1 text-sm leading-snug font-semibold text-ink transition-colors group-hover:text-primary">
            {card.name}
          </span>
          {price ? (
            <span className="shrink-0 text-sm font-semibold text-ink tabular-nums">
              {formatINR(price.dp ?? price.mrp, { whole: true })}
            </span>
          ) : null}
        </span>

        {price?.dp != null ? (
          <span className="text-[11px] text-muted tabular-nums">MRP {formatINR(price.mrp, { whole: true })}</span>
        ) : null}

        {shown.length || showBrand ? (
          <span className="mt-0.5 flex min-w-0 items-center justify-between gap-2 text-[11px] text-muted">
            {shown.length ? (
              <span className="flex shrink-0 items-center gap-1" aria-label={`${card.swatches.length} ${card.swatches.length === 1 ? 'colour' : 'colours'}`}>
                {shown.map((s, i) => (
                  <span
                    key={`${s.name}-${i}`}
                    title={s.name}
                    className={`size-3 rounded-full ring-1 ${i === 0 ? 'ring-gold/50' : 'ring-ink/15'}`}
                    style={{ background: s.hex ?? '#d9d6d0' }}
                  />
                ))}
                {extra > 0 ? <span className="ml-0.5 tabular-nums">+{extra}</span> : null}
              </span>
            ) : (
              <span />
            )}
            {showBrand ? (
              <span translate="no" className="truncate font-medium tracking-[0.04em] uppercase">
                {formatBrandLabel(card.brand)}
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
    </Link>
  );
}
