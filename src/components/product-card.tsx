import Link from 'next/link';
import { ImageOff } from 'lucide-react';
import { formatBrandLabel, type CatalogueCard } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';

/**
 * Gallery tile: a 4:5 photo on a soft tonal mat with a faint photo edge, then the name (two lines at most), the price and
 * the finish dots. Brand name only when browsing all brands. Renders ZERO price markup for Warehouse.
 */
export function ProductCard({ card, eager = false, showBrand = false }: { card: CatalogueCard; eager?: boolean; showBrand?: boolean }) {
  const shown = card.swatches.slice(0, 5);
  const extra = card.swatches.length - shown.length;
  const price = card.price;

  return (
    <Link href={`/products/${card.id}`} className="press group flex w-full flex-col [contain-intrinsic-size:auto_360px] [content-visibility:auto]">
      <span className="relative block aspect-[4/5] overflow-hidden rounded-[22px] bg-tint after:pointer-events-none after:absolute after:inset-0 after:rounded-[22px] after:ring-1 after:ring-ink/[0.06] after:ring-inset after:transition-[box-shadow] after:duration-300 group-hover:after:ring-gold/45">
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
      </span>

      <span className="flex flex-1 flex-col gap-1.5 px-0.5 pt-3.5">
        <span className="line-clamp-2 text-[15px] leading-[1.3] font-semibold tracking-[-0.01em] text-ink transition-colors group-hover:text-primary">{card.name}</span>

        {price ? (
          <span className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
            <span className="text-sm font-bold text-ink">{formatINR(price.dp ?? price.mrp, { whole: true })}</span>
            {price.dp != null ? <span className="text-[11px] text-muted">MRP {formatINR(price.mrp, { whole: true })}</span> : null}
          </span>
        ) : null}

        {shown.length || showBrand ? (
          <span className="mt-0.5 flex min-w-0 items-center justify-between gap-2 text-[11px] text-muted">
            {shown.length ? (
              <span className="flex shrink-0 items-center gap-1" aria-label={`${card.swatches.length} ${card.swatches.length === 1 ? 'colour' : 'colours'}`}>
                {shown.map((s, i) => (
                  <span
                    key={`${s.name}-${i}`}
                    title={s.name}
                    className={`size-3 rounded-full ring-1 ${i === 0 ? 'ring-gold' : 'ring-ink/25'}`}
                    style={{ background: s.hex ?? 'var(--tint)' }}
                  />
                ))}
                {extra > 0 ? <span className="ml-0.5 tabular-nums">+{extra}</span> : null}
              </span>
            ) : (
              <span />
            )}
            {showBrand ? (
              <span translate="no" className="truncate font-medium">
                {formatBrandLabel(card.brand)}
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
    </Link>
  );
}
