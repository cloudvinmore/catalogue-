import type { DisplayPrice } from '@/lib/catalogue-shared';
import { formatRupees } from '@/lib/money';

/** The tax basis is part of the price: MRP and SRP include GST, trade prices are quoted before it. */
const basis = (price: DisplayPrice) => (price.taxIncluded ? 'GST included' : '+ GST');
/** "MRP", "SRP" and "DP" say what the figure is; a marked-up figure needs no label of its own. */
const tag = (price: DisplayPrice) => (price.label === 'Price' ? null : price.label);

/**
 * `traceRef` is the login's catalogue reference for this product, `<login 6>-<product 4>` (`lib/dealer/trace-code.ts`), and
 * `firm` its name: both sit right beside the figure so a photo of the price carries them.
 */
export type DealerPriceNote = { traceRef: string; firm: string };

/** One line under a catalogue tile. */
export function DealerPriceLine({ price, traceRef }: { price: DisplayPrice; traceRef?: string | null }) {
  return (
    <span className="flex flex-wrap items-baseline gap-x-1.5 tabular-nums">
      <span className="text-sm font-bold text-ink">{formatRupees(price.amount)}</span>
      <span className="text-[11px] text-muted">{[tag(price), basis(price)].filter(Boolean).join(' ')}</span>
      {traceRef ? (
        <span className="text-[11px] font-medium text-muted" translate="no">
          Ref {traceRef}
        </span>
      ) : null}
    </span>
  );
}

/** The large figure on a product page. */
export function DealerPriceFigure({ price, note }: { price: DisplayPrice; note?: DealerPriceNote }) {
  return (
    <>
      <div className="flex items-baseline gap-2">
        <p className="text-2xl leading-none font-bold tracking-[-0.03em] text-ink tabular-nums md:text-3xl">{formatRupees(price.amount)}</p>
        {tag(price) ? <span className="text-xs font-medium text-muted">{tag(price)}</span> : null}
      </div>
      <p className="mt-1.5 flex flex-wrap items-baseline gap-x-3 text-xs text-muted">
        <span>{basis(price)}</span>
        {note ? (
          <span className="text-[11px] font-medium tabular-nums" translate="no">
            Ref · {note.traceRef}
          </span>
        ) : null}
      </p>
      {/* MRP and SRP are retail prices, so only trade figures (DP, marked up) are called a private trade rate. */}
      {note ? (
        <p className="mt-2 text-xs font-medium break-words text-muted">
          {price.label === 'DP' || price.label === 'Price' ? 'Private trade rate · ' : null}Prepared for {note.firm}
        </p>
      ) : null}
    </>
  );
}
