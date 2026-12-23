'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { ColourSwatch } from '@/components/ui/colour-swatch';
import { showFlash } from '@/components/flash';
import { Switch } from '@/components/ui/switch';
import { AVAILABILITY_OPTIONS, OUT_OF_STOCK, isOutOfStock, stockSummary } from '@/lib/specs';
import { cn } from '@/lib/utils';
import { setProductAvailability } from './actions';
import { PillRadio } from './details-fields';
import { StockVariantDialog, type StockVariantItem } from './stock-variant-dialog';
import { OFFLINE_ERROR } from '@/lib/net-action';

/** Sent when the card below has saved, so the open product form takes the new value and a later "Save product" keeps it. */
export const AVAILABILITY_EVENT = 'indfurn:availability';

type Availability = (typeof AVAILABILITY_OPTIONS)[number] | '';

const IN_STOCK = AVAILABILITY_OPTIONS.filter((o) => !isOutOfStock(o));

/**
 * The Stock section of the full product form. ON always means in stock. Several colours: `StockVariantDialog` sets each one.
 * Saves by itself, apart from the form, which hears of it through `AVAILABILITY_EVENT`.
 */
export function AvailabilityCard({
  productId,
  productName = 'Product',
  initial,
  initialOutOfStockVariantIds = [],
  variants = [],
}: {
  productId: string;
  productName?: string;
  initial: Availability;
  initialOutOfStockVariantIds?: readonly string[];
  variants?: StockVariantItem[];
}) {
  const [value, setValue] = useState<Availability>(initial);
  const [oosIds, setOosIds] = useState<string[]>([...initialOutOfStockVariantIds]);
  const [managingColours, setManagingColours] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const multiColour = variants.length > 1;
  const summary = stockSummary({ availability: value, out_of_stock_variants: oosIds }, variants.map((v) => v.id));
  const out = summary === 'out_of_stock';
  const partial = summary === 'partial';
  const oosSet = new Set(oosIds.map((id) => id.toLowerCase()));
  const outCount = variants.filter((v) => out || oosSet.has(v.id.toLowerCase())).length;

  const save = (next: Availability) => {
    if (pending) return;
    setError(null);
    start(async () => {
      const res = await setProductAvailability({ id: productId, availability: next }).catch(() => ({ ok: false as const, error: OFFLINE_ERROR }));
      if (!res.ok) return setError(res.error);
      setValue(next);
      setOosIds([]);
      window.dispatchEvent(new CustomEvent(AVAILABILITY_EVENT, { detail: next }));
    });
  };

  return (
    <>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p id="in-stock-h" className="text-[15px] font-semibold">
            {out ? 'Out of stock' : partial ? `${outCount} of ${variants.length} colours out of stock` : 'In stock'}
          </p>
          <p id="in-stock-note" className="mt-0.5 text-sm text-pretty text-muted">
            {out ? 'It stays in the catalogue, but nobody can quote or order it.' : value || 'Not set'}
          </p>
        </div>
        {multiColour ? (
          <Button variant="outline" onClick={() => setManagingColours(true)} className="shrink-0">
            Change stock
          </Button>
        ) : (
          <Switch checked={!out} onCheckedChange={(on) => save(on ? IN_STOCK[0] : OUT_OF_STOCK)} disabled={pending} aria-label="In stock" aria-describedby="in-stock-note" />
        )}
      </div>
      {multiColour ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-2">
          {variants.map((v) => (
            <li key={v.id} className="inline-flex items-center gap-2 text-sm text-ink-2">
              <ColourSwatch hex={v.color_hex} size="dot" unavailable={out || oosSet.has(v.id.toLowerCase())} />
              {v.color_name}
              {out || !oosSet.has(v.id.toLowerCase()) ? null : <span className="text-muted">Out of stock</span>}
            </li>
          ))}
        </ul>
      ) : out ? null : (
        <fieldset className="flex min-w-0 flex-wrap gap-2" disabled={pending}>
          <legend className="mb-2 text-[13px] font-semibold text-ink-2">Availability</legend>
          {IN_STOCK.map((o) => (
            <PillRadio key={o} name="availability-now" value={o} label={o} checked={value === o} onChange={() => save(o)} />
          ))}
        </fieldset>
      )}
      <p role={error ? 'alert' : 'status'} className={cn('text-sm empty:hidden', error ? 'text-danger' : 'text-muted')}>
        {error ?? (pending ? 'Saving…' : 'Saved as soon as you change it.')}
      </p>

      {multiColour ? (
        <StockVariantDialog
          open={managingColours}
          onClose={() => setManagingColours(false)}
          productId={productId}
          productName={productName}
          availability={value || null}
          outOfStockVariantIds={oosIds}
          variants={variants}
          onSaved={(next) => {
            setValue(next.availability);
            setOosIds(next.outOfStockVariantIds);
            window.dispatchEvent(new CustomEvent(AVAILABILITY_EVENT, { detail: next.availability }));
            const count = next.outOfStockVariantIds.length;
            showFlash(
              isOutOfStock(next.availability)
                ? `${productName} marked out of stock`
                : count > 0
                  ? `${productName}: ${count} of ${variants.length} colours out of stock`
                  : `${productName}: all colours in stock`,
            );
          }}
        />
      ) : null}
    </>
  );
}
