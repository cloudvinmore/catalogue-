import Link from 'next/link';
import { ImageOff } from 'lucide-react';
import type { CatalogueCard, Price } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';
import { BrandBadge } from '@/components/ui/badge';

/**
 * Gallery card, photo first: a square white plinth (crop biased low to hide titles baked into the photos), then the name in the
 * display face, colour dots and SKU, and the price in tabular figures straight on the canvas.
 */
export function ProductCard({ card, eager = false }: { card: CatalogueCard; eager?: boolean }) {
  const shown = card.swatches.slice(0, 5);
  const extra = card.swatches.length - shown.length;
  return (
    <Link href={`/products/${card.id}`} className="group flex w-full flex-col [contain-intrinsic-size:auto_360px] [content-visibility:auto]">
      <span className="relative block aspect-square overflow-hidden rounded-2xl bg-surface shadow-[inset_0_0_0_1px_var(--line)]">
        {card.heroUrl ? (
          <img
            src={card.heroUrl}
            alt={card.name}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            className="size-full object-cover object-[50%_72%] transition-transform duration-700 ease-[var(--ease-out)] group-hover:scale-[1.035]"
          />
        ) : (
          <span className="flex size-full items-center justify-center text-muted">
            <ImageOff className="size-6" strokeWidth={1.5} aria-label="No photo yet" />
          </span>
        )}
        <BrandBadge brand={card.brand} subBrand={card.sub_brand} className="absolute top-2.5 left-2.5" />
      </span>
      <span className="mt-3.5 flex flex-1 flex-col gap-1.5 px-0.5">
        <span className="line-clamp-2 font-display text-[19px] leading-[1.15] font-semibold tracking-[-0.005em] text-ink transition-colors group-hover:text-primary md:text-[20px]">
          {card.name}
        </span>
        <span className="flex min-w-0 items-center gap-2 text-[11.5px] text-muted">
          {shown.length ? (
            <span className="flex shrink-0 items-center gap-1" aria-label={`${card.swatches.length} ${card.swatches.length === 1 ? 'colour' : 'colours'}`}>
              {shown.map((s, i) => (
                <span key={`${s.name}-${i}`} title={s.name} className="size-3 rounded-full ring-1 ring-black/15 ring-inset" style={{ background: s.hex ?? '#d9d6d0' }} />
              ))}
              {extra > 0 ? <span className="ml-0.5 tabular-nums">+{extra}</span> : null}
            </span>
          ) : null}
          <span className="truncate tracking-[0.02em] tabular-nums">{card.sku_code}</span>
        </span>
        {card.price ? <CardPrice price={card.price} /> : null}
      </span>
    </Link>
  );
}

function CardPrice({ price }: { price: Price }) {
  if (price.dp != null) {
    return (
      <span className="mt-auto flex flex-wrap items-baseline gap-x-2 pt-1">
        <span className="text-[16px] font-semibold tracking-[-0.01em] tabular-nums">{formatINR(price.dp, { whole: true })}</span>
        <span className="text-[11.5px] text-muted tabular-nums">
          MRP <span className="line-through">{formatINR(price.mrp, { whole: true })}</span>
        </span>
      </span>
    );
  }
  return (
    <span className="mt-auto flex items-baseline gap-1.5 pt-1">
      <span className="text-[16px] font-semibold tracking-[-0.01em] tabular-nums">{formatINR(price.mrp, { whole: true })}</span>
      <span className="micro text-[10px] text-muted">MRP</span>
    </span>
  );
}
