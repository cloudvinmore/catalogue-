import type { DisplayPrice } from '@/lib/catalogue-shared';
import { formatRupees } from '@/lib/money';

/** The tax basis is part of the price: SRP includes GST, trade prices are quoted before it. */
const basis = (price: DisplayPrice) => (price.taxIncluded ? 'GST included' : '+ GST');
/** "SRP" and "DP" say what the figure is; a marked-up figure needs no label of its own. */
const tag = (price: DisplayPrice) => (price.label === 'Price' ? null : price.label);

/** One line under a catalogue tile. */
export function DealerPriceLine({ price }: { price: DisplayPrice }) {
  return (
    <span className="flex flex-wrap items-baseline gap-x-1.5 tabular-nums">
      <span className="text-sm font-bold text-ink">{formatRupees(price.amount)}</span>
      <span className="text-[11px] text-muted">{[tag(price), basis(price)].filter(Boolean).join(' ')}</span>
    </span>
  );
}

/** The large figure on a product page. */
export function DealerPriceFigure({ price }: { price: DisplayPrice }) {
  return (
    <>
      <div className="flex items-baseline gap-2">
        <p className="text-3xl leading-none font-bold tracking-[-0.03em] text-ink tabular-nums">{formatRupees(price.amount)}</p>
        {tag(price) ? <span className="text-xs font-medium text-muted">{tag(price)}</span> : null}
      </div>
      <p className="mt-1.5 text-xs text-muted">{basis(price)}</p>
    </>
  );
}
