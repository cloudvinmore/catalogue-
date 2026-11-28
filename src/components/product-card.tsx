import Link from 'next/link';
import { ImageOff } from 'lucide-react';
import type { CatalogueCard, Price } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';
import { BrandBadge } from '@/components/ui/badge';

export function ProductCard({ card, eager = false }: { card: CatalogueCard; eager?: boolean }) {
  const extra = card.swatches.length - 6;
  return (
    <Link
      href={`/products/${card.id}`}
      className="group flex flex-col overflow-hidden rounded-lg border border-line bg-surface [contain-intrinsic-size:auto_320px] [content-visibility:auto] hover:border-ink/40"
    >
      <span className="relative block aspect-square bg-white">
        {card.heroUrl ? (
          <img
            src={card.heroUrl}
            alt={card.name}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            className="size-full object-contain p-2"
          />
        ) : (
          <span className="flex size-full items-center justify-center text-muted">
            <ImageOff className="size-6" aria-label="No photo yet" />
          </span>
        )}
        <BrandBadge brand={card.brand} subBrand={card.sub_brand} className="absolute top-2 left-2" />
      </span>
      <span className="flex flex-1 flex-col gap-1 p-2.5">
        <span className="line-clamp-2 text-sm leading-snug font-semibold group-hover:underline">{card.name}</span>
        <span className="text-xs text-muted">{card.sku_code}</span>
        {card.swatches.length ? (
          <span className="flex items-center gap-1" aria-label={`${card.swatches.length} colours`}>
            {card.swatches.slice(0, 6).map((s, i) => (
              <span key={`${s.name}-${i}`} title={s.name} className="size-3.5 rounded-full border border-black/15" style={{ background: s.hex ?? '#d4d4d4' }} />
            ))}
            {extra > 0 ? <span className="text-xs text-muted">+{extra}</span> : null}
          </span>
        ) : null}
        {card.price ? <CardPrice price={card.price} /> : null}
      </span>
    </Link>
  );
}

function CardPrice({ price }: { price: Price }) {
  if (price.dp != null) {
    return (
      <span className="mt-auto pt-1">
        <span className="flex items-baseline gap-1">
          <span className="text-[11px] font-semibold text-muted">DP</span>
          <span className="text-base font-bold">{formatINR(price.dp, { whole: true })}</span>
        </span>
        <span className="block text-xs text-muted">
          MRP <span className="line-through">{formatINR(price.mrp, { whole: true })}</span>
        </span>
      </span>
    );
  }
  return (
    <span className="mt-auto flex items-baseline gap-1 pt-1">
      <span className="text-base font-bold">{formatINR(price.mrp, { whole: true })}</span>
      <span className="text-[11px] font-semibold text-muted">MRP</span>
    </span>
  );
}
