'use client';

import { useState, useTransition } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { showFlash } from '@/components/flash';
import { Switch } from '@/components/ui/switch';
import { AVAILABILITY_OPTIONS, OUT_OF_STOCK, isOutOfStock, stockSummary } from '@/lib/specs';
import { cn } from '@/lib/utils';
import { setProductAvailability } from './actions';
import { PillRadio } from './details-fields';
import { StockVariantDialog, type StockVariantItem } from './stock-variant-dialog';

/** Sent when the card below has saved, so the open product form takes the new value and a later "Save product" keeps it. */
export const AVAILABILITY_EVENT = 'indfurn:availability';

type Availability = (typeof AVAILABILITY_OPTIONS)[number] | '';

const IN_STOCK = AVAILABILITY_OPTIONS.filter((o) => !isOutOfStock(o));

/**
 * Stock control card on `/admin/products/[id]`:
 * - Multi-colour products (`variants.length > 1`): opens `StockVariantDialog` so managers can toggle individual colours or all at once.
 * - Single-colour or 0-colour products: keeps the 1-tap Out of stock switch + "Put back in stock" prompt.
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
  const [asking, setAsking] = useState(false);
  const [managingColours, setManagingColours] = useState(false);
  const [choice, setChoice] = useState<Availability>(IN_STOCK[0]);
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
      const res = await setProductAvailability({ id: productId, availability: next }).catch(() => ({ ok: false as const, error: 'No connection. Check the network and try again.' }));
      if (!res.ok) return setError(res.error);
      setValue(next);
      setOosIds([]);
      setAsking(false);
      window.dispatchEvent(new CustomEvent(AVAILABILITY_EVENT, { detail: next }));
    });
  };

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id="out-of-stock-h" className="font-semibold">
              {multiColour ? 'Stock & colour availability' : OUT_OF_STOCK}
            </h2>
            <p id="out-of-stock-note" className="mt-1 text-sm text-pretty text-muted">
              {out
                ? 'All colours are out of stock for staff and dealers, and left out of the kiosk. Shortlist, quotations and enquiries are switched off.'
                : partial
                  ? `${outCount} of ${variants.length} colours are out of stock. The remaining colours stay orderable for staff and dealers.`
                  : value
                    ? `Now ${value}. ${multiColour ? 'Manage individual colours or mark all out of stock.' : 'Switch on to label it out of stock for staff and dealers and leave it out of the kiosk.'}`
                    : multiColour
                      ? 'All colours are currently in stock. Manage individual colours or mark all out of stock.'
                      : 'Switch on to label it out of stock for staff and dealers and leave it out of the kiosk.'}
            </p>
            {multiColour ? (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {variants.map((v) => {
                  const vOut = out || oosSet.has(v.id.toLowerCase());
                  return (
                    <span
                      key={v.id}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium',
                        vOut ? 'border-line bg-tint/70 text-muted line-through' : 'border-line bg-surface text-ink-2',
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn('relative size-2.5 shrink-0 overflow-hidden rounded-full ring-1 ring-ink/20', vOut && 'opacity-55')}
                        style={{ background: v.color_hex ?? 'var(--tint)' }}
                      >
                        {vOut ? <span className="absolute inset-0 m-auto h-[1.5px] w-4 -rotate-45 bg-ink" /> : null}
                      </span>
                      {v.color_name}
                    </span>
                  );
                })}
              </div>
            ) : null}
          </div>

          {multiColour ? (
            <Button variant="outline" onClick={() => setManagingColours(true)} className="shrink-0 whitespace-nowrap">
              <SlidersHorizontal aria-hidden /> Manage
            </Button>
          ) : (
            <Switch
              className="mt-2"
              checked={out}
              onCheckedChange={(on) => {
                if (on) save(OUT_OF_STOCK);
                else {
                  setError(null);
                  setChoice(IN_STOCK[0]);
                  setAsking(true);
                }
              }}
              disabled={pending}
              aria-labelledby="out-of-stock-h"
              aria-describedby="out-of-stock-note"
            />
          )}
        </div>

        {error && !asking ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
      </CardContent>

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
                  ? `${productName} · ${count} of ${variants.length} colours out of stock`
                  : `${productName} · all colours in stock (${next.availability})`,
            );
          }}
        />
      ) : (
        <FloatingDialog
          open={asking}
          onClose={() => setAsking(false)}
          title="Put back in stock"
          note="What is the availability now? The switch stays on Out of stock until you confirm."
          size="sm"
          busy={pending}
          focusSelector={null}
          footer={
            <div className="flex flex-col gap-2">
              {error ? (
                <p role="alert" className="text-sm text-danger">
                  {error}
                </p>
              ) : null}
              <DialogActions>
                <Button variant="ghost" onClick={() => setAsking(false)} disabled={pending}>
                  Cancel
                </Button>
                <Button onClick={() => save(choice)} disabled={pending}>
                  {pending ? 'Saving…' : 'Put back in stock'}
                </Button>
              </DialogActions>
            </div>
          }
        >
          <fieldset className="flex min-w-0 flex-col gap-3" disabled={pending}>
            <legend className="sr-only">Availability now</legend>
            <p aria-hidden className="text-[13px] font-semibold text-ink-2">
              Availability now
            </p>
            <div className="flex flex-wrap gap-2">
              {IN_STOCK.map((o) => (
                <PillRadio key={o} name="availability-now" value={o} label={o} checked={choice === o} onChange={() => setChoice(o)} />
              ))}
            </div>
          </fieldset>
        </FloatingDialog>
      )}
    </Card>
  );
}

