import Link from 'next/link';
import { ImageOff } from 'lucide-react';
import type { CatalogueCard, Price } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';
import { BrandBadge } from '@/components/ui/badge';

/** Photo first: a hairline-framed image, then name, colours and price straight on the canvas. */
export function ProductCard({ card, eager = false }: { card: CatalogueCard; eager?: boolean }) {
  const shown = card.swatches.slice(0, 5);
  const extra = card.swatches.length - shown.length;
  return (
    <Link href={`/products/${card.id}`} className="group flex w-full flex-col [contain-intrinsic-size:auto_340px] [content-visibility:auto]">
      <span className="relative block aspect-square overflow-hidden rounded-2xl border border-line bg-white">
        {card.heroUrl ? (
          <img
            src={card.heroUrl}
            alt={card.name}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            className="size-full object-cover object-[50%_72%] transition-transform duration-500 group-hover:scale-[1.03]"
          />
        ) : (
          <span className="flex size-full items-center justify-center text-muted">
            <ImageOff className="size-6" aria-label="No photo yet" />
          </span>
        )}
        <BrandBadge brand={card.brand} subBrand={card.sub_brand} className="absolute top-2.5 left-2.5" />
      </span>
      <span className="mt-3 flex flex-1 flex-col gap-1.5 px-0.5">
        <span className="line-clamp-2 text-[15px] leading-snug font-semibold">{card.name}</span>
        <span className="flex items-center gap-2 text-xs text-muted">
          {shown.length ? (
            <span className="flex items-center gap-1" aria-label={`${card.swatches.length} ${card.swatches.length === 1 ? 'colour' : 'colours'}`}>
              {shown.map((s, i) => (
                <span key={`${s.name}-${i}`} title={s.name} className="size-3.5 rounded-full ring-1 ring-black/15 ring-inset" style={{ background: s.hex ?? '#d9d6d0' }} />
              ))}
              {extra > 0 ? <span className="ml-0.5">+{extra}</span> : null}
            </span>
          ) : null}
          <span className="truncate">{card.sku_code}</span>
        </span>
        {card.price ? <CardPrice price={card.price} /> : null}
      </span>
    </Link>
  );
}

function CardPrice({ price }: { price: Price }) {
  if (price.dp != null) {
    return (
      <span className="mt-auto flex flex-wrap items-baseline gap-x-2 pt-0.5">
        <span className="text-[17px] font-semibold tabular-nums">{formatINR(price.dp, { whole: true })}</span>
        <span className="text-xs text-muted tabular-nums">
          MRP <span className="line-through">{formatINR(price.mrp, { whole: true })}</span>
        </span>
      </span>
    );
  }
  return (
    <span className="mt-auto flex items-baseline gap-1.5 pt-0.5">
      <span className="text-[17px] font-semibold tabular-nums">{formatINR(price.mrp, { whole: true })}</span>
      <span className="text-xs text-muted">MRP</span>
    </span>
  );
}
