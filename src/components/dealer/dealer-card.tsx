import Link from 'next/link';
import { ImageOff } from 'lucide-react';
import { DealerPriceLine } from '@/components/dealer/dealer-price';
import { BrandBadge } from '@/components/ui/badge';
import type { DealerCard } from '@/lib/dealer/catalogue';
import { OUT_OF_STOCK, isOutOfStock } from '@/lib/specs';
import { cn } from '@/lib/utils';

/** A dealer catalogue tile: photo, name, price if there is one, finish dots, this login's reference in small text. No shortlist, no product code. */
export function DealerProductCard({
  card,
  eager = false,
  showBrand = false,
  virtualize = true,
  rise,
}: {
  card: DealerCard;
  eager?: boolean;
  showBrand?: boolean;
  /** False where Back must land on the same spot: a skipped card is only a 300px guess. */
  virtualize?: boolean;
  /** Position in its batch: the tile rises into place, staggered. */
  rise?: number;
}) {
  const shown = card.swatches.slice(0, 5);
  const extra = card.swatches.length - shown.length;
  const soldOut = isOutOfStock(card.availability);
  return (
    <Link
      href={`/dealer/products/${card.id}`}
      draggable={false}
      className={cn('press group flex w-full flex-col', virtualize && '[contain-intrinsic-size:auto_300px] [content-visibility:auto]', rise !== undefined && 'card-rise')}
      style={rise === undefined ? undefined : ({ '--i': rise } as React.CSSProperties)}
    >
      <span className="relative block aspect-square overflow-hidden rounded-panel bg-tint shadow-contact after:pointer-events-none after:absolute after:inset-0 after:rounded-panel after:ring-1 after:ring-black/10 after:ring-inset">
        {card.heroUrl ? (
          <img src={card.heroUrl} alt="" draggable={false} loading={eager ? 'eager' : 'lazy'} decoding="async" className={cn('size-full object-cover object-[50%_82%]', soldOut && 'blur-[2px] saturate-50')} />
        ) : (
          <span className="flex size-full items-center justify-center text-muted">
            <ImageOff className="size-6" strokeWidth={1.5} aria-label="No photo yet" />
          </span>
        )}
        {showBrand ? <BrandBadge brand={card.brand} className="absolute top-2.5 left-2.5" /> : null}
        {soldOut ? <span className="glass absolute bottom-2.5 left-2.5 rounded-tag px-2 py-0.5 text-[11px] font-semibold text-ink">{OUT_OF_STOCK}</span> : null}
      </span>
      <span className="flex flex-col gap-1.5 px-0.5 pt-3">
        <span className="line-clamp-2 text-[15px] leading-[1.3] font-semibold tracking-[-0.01em] break-words text-ink group-hover:text-primary">{card.name}</span>
        {/* With a price the reference sits on its line, so a photo of the figure carries it. */}
        {card.price ? (
          <DealerPriceLine price={card.price} traceRef={card.ref} />
        ) : (
          <span className="text-[11px] text-muted tabular-nums" translate="no">
            Ref {card.ref}
          </span>
        )}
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
