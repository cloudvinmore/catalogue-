import Link from 'next/link';
import { ImageOff } from 'lucide-react';
import { DealerPriceLine } from '@/components/dealer/dealer-price';
import { BrandBadge } from '@/components/ui/badge';
import type { DealerCard } from '@/lib/dealer/catalogue';

/** A dealer catalogue tile: photo, name, price if there is one, finish dots. No shortlist, no product code. */
export function DealerProductCard({ card, eager = false, showBrand = false }: { card: DealerCard; eager?: boolean; showBrand?: boolean }) {
  const shown = card.swatches.slice(0, 5);
  const extra = card.swatches.length - shown.length;
  return (
    <Link href={`/dealer/products/${card.id}`} className="press group flex w-full flex-col [contain-intrinsic-size:auto_300px] [content-visibility:auto]">
      <span className="relative block aspect-square overflow-hidden rounded-panel bg-tint shadow-contact after:pointer-events-none after:absolute after:inset-0 after:rounded-panel after:ring-1 after:ring-black/10 after:ring-inset">
        {card.heroUrl ? (
          <img src={card.heroUrl} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" className="size-full object-cover object-[50%_82%]" />
        ) : (
          <span className="flex size-full items-center justify-center text-muted">
            <ImageOff className="size-6" strokeWidth={1.5} aria-label="No photo yet" />
          </span>
        )}
        {showBrand ? <BrandBadge brand={card.brand} className="absolute top-2.5 left-2.5" /> : null}
      </span>
      <span className="flex flex-col gap-1.5 px-0.5 pt-3">
        <span className="line-clamp-2 text-[15px] leading-[1.3] font-semibold tracking-[-0.01em] break-words text-ink group-hover:text-primary">{card.name}</span>
        {card.price ? <DealerPriceLine price={card.price} /> : null}
        {shown.length ? (
          <span role="img" className="mt-0.5 flex items-center gap-1" aria-label={`${card.swatches.length} ${card.swatches.length === 1 ? 'colour' : 'colours'}`}>
            {shown.map((s, i) => (
              <span key={`${s.name}-${i}`} className="size-3 rounded-full ring-1 ring-ink/25" style={{ background: s.hex ?? 'var(--tint)' }} />
            ))}
            {extra > 0 ? <span className="ml-0.5 text-[11px] text-muted tabular-nums">+{extra}</span> : null}
          </span>
        ) : null}
      </span>
    </Link>
  );
}

export const DEALER_GRID = 'grid grid-cols-2 gap-x-3 gap-y-7 sm:grid-cols-3 sm:gap-x-4 lg:grid-cols-4';
