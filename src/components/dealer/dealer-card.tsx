import Link from 'next/link';
import { ImageOff } from 'lucide-react';
import { ColourAvailability } from '@/components/colour-availability';
import { DealerPriceLine } from '@/components/dealer/dealer-price';
import { OutOfStockCardOverlay } from '@/components/out-of-stock-mark';
import { BrandMark } from '@/components/ui/badge';
import type { DealerCard } from '@/lib/dealer/catalogue';
import { isOutOfStock } from '@/lib/specs';
import { cn } from '@/lib/utils';

/** A dealer catalogue tile: clean photo, optional brand typography, name, price if there is one, finish dots, this login's reference in small text. No shortlist, no product code. */
export function DealerProductCard({
  card,
  eager = false,
  showBrand = false,
  virtualize = true,
  rise,
  prefetch,
}: {
  card: DealerCard;
  eager?: boolean;
  showBrand?: boolean;
  /** False where Back must land on the same spot: a skipped card is only a 300px guess. */
  virtualize?: boolean;
  /** Position in its batch: the tile rises into place, staggered. */
  rise?: number;
  /** False where the card is rarely followed (the Similar products strip). */
  prefetch?: boolean;
}) {
  const soldOut = card.stockState === 'out_of_stock' || isOutOfStock(card.availability);
  return (
    <Link
      href={`/dealer/products/${card.id}`}
      prefetch={prefetch}
      draggable={false}
      className={cn('press group flex w-full flex-col', virtualize && '[contain-intrinsic-size:auto_300px] [content-visibility:auto]', rise !== undefined && 'card-rise')}
      style={rise === undefined ? undefined : ({ '--i': rise } as React.CSSProperties)}
    >
      <span className="relative block aspect-square overflow-hidden rounded-panel bg-tint shadow-contact after:pointer-events-none after:absolute after:inset-0 after:rounded-panel after:ring-1 after:ring-black/10 after:ring-inset">
        {card.heroUrl ? (
          <img src={card.heroUrl} alt="" draggable={false} loading={eager ? 'eager' : 'lazy'} decoding="async" className="size-full object-cover object-[50%_82%]" />
        ) : (
          <span className="flex size-full items-center justify-center text-muted">
            <ImageOff className="size-6" strokeWidth={1.5} aria-label="No photo yet" />
          </span>
        )}
        {soldOut ? <OutOfStockCardOverlay /> : null}
      </span>
      <span className="flex min-w-0 flex-col gap-1.5 px-0.5 pt-3">
        <span className="flex min-w-0 flex-col gap-0.5">
          {showBrand ? <BrandMark brand={card.brand} /> : null}
          <span className="line-clamp-2 text-[15px] leading-[1.3] font-semibold tracking-[-0.01em] break-words text-ink group-hover:text-primary">{card.name}</span>
        </span>
        {/* With a price the reference sits on its line, so a photo of the figure carries it. */}
        {card.price ? (
          <DealerPriceLine price={card.price} traceRef={card.ref} />
        ) : (
          <span className="text-[11px] text-muted tabular-nums" translate="no">
            Ref · {card.ref}
          </span>
        )}
        <ColourAvailability swatches={card.swatches} />
      </span>
    </Link>
  );
}

export const DEALER_GRID = 'grid grid-cols-2 gap-x-3 gap-y-7 sm:grid-cols-3 sm:gap-x-4 lg:grid-cols-4';
