'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Switch } from '@/components/ui/switch';
import { AVAILABILITY_OPTIONS, OUT_OF_STOCK, isOutOfStock } from '@/lib/specs';
import { setProductAvailability } from './actions';
import { PillRadio } from './details-fields';

/** Sent when the card below has saved, so the open product form takes the new value and a later "Save product" keeps it. */
export const AVAILABILITY_EVENT = 'indfurn:availability';

type Availability = (typeof AVAILABILITY_OPTIONS)[number] | '';

const IN_STOCK = AVAILABILITY_OPTIONS.filter((o) => !isOutOfStock(o));

/** One-tap "Out of stock" for a catalogue editor. Coming back into stock asks what the product is now. */
export function AvailabilityCard({ productId, initial }: { productId: string; initial: Availability }) {
  const [value, setValue] = useState<Availability>(initial);
  const [asking, setAsking] = useState(false);
  const [choice, setChoice] = useState<Availability>(IN_STOCK[0]);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const out = isOutOfStock(value);

  const save = (next: Availability) => {
    if (pending) return;
    setError(null);
    start(async () => {
      const res = await setProductAvailability({ id: productId, availability: next }).catch(() => ({ ok: false as const, error: 'No connection. Check the network and try again.' }));
      if (!res.ok) return setError(res.error);
      setValue(next);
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
              {OUT_OF_STOCK}
            </h2>
            <p id="out-of-stock-note" className="mt-1 text-sm text-pretty text-muted">
              {out
                ? 'Labelled out of stock for staff and dealers, and left out of the kiosk. Shortlist, quotations and dealer enquiries are switched off while it is out of stock.'
                : value
                  ? `Now ${value}. Switch on to label it out of stock for staff and dealers and leave it out of the kiosk.`
                  : 'Switch on to label it out of stock for staff and dealers and leave it out of the kiosk.'}
            </p>
          </div>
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
        </div>

        {error && !asking ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
      </CardContent>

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
    </Card>
  );
}
