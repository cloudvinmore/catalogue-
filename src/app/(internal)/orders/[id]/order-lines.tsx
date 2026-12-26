'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ImageOff, Loader2, Minus, Plus, Trash2 } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { Button } from '@/components/ui/button';
import { ColourSwatch } from '@/components/ui/colour-swatch';
import { cartonLabel } from '@/lib/carton';
import { TRAY } from '@/components/ui/pill-styles';
import { colourLabel } from '@/lib/color-presets';
import { discountError, formatINR, gstBasisLabel, lineFigures, loosePiece, type DiscountType } from '@/lib/money';
import { patchOrder } from '@/lib/orders-client';
import type { OrderLine } from '@/lib/orders-shared';
import { setPendingSave } from '@/lib/pending-saves';
import { cn } from '@/lib/utils';

function Thumb({ url, name }: { url: string | null; name: string }) {
  return url ? (
    <img src={url} alt={name} width={64} height={64} loading="lazy" className="size-16 shrink-0 rounded-panel border border-line bg-tint/40 object-cover object-[50%_72%]" />
  ) : (
    <span className="flex size-16 shrink-0 items-center justify-center rounded-panel border border-dashed border-line-strong bg-tint/30 text-muted">
      <ImageOff className="size-5" aria-label="No photo" />
    </span>
  );
}

const discountLabel = (l: OrderLine) => (l.discountValue > 0 ? (l.discountType === 'PERCENT' ? `${l.discountValue}% off` : `${formatINR(l.discountValue)} off each`) : 'No discount');

/** How a dealer-price line splits into cartons, and what the loose pieces carry. Nothing when the quantity fills cartons. */
function LooseNote({ qty, packQty, charge, className }: { qty: number; packQty: number | null; charge: number; className?: string }) {
  const split = cartonLabel(qty, packQty);
  if (!split) return null;
  return (
    <p className={cn('text-[13px] text-pretty text-ink-2 tabular-nums', className)}>
      {split}
      {charge > 0 ? (
        <>
          {' · '}
          <span className="whitespace-nowrap">Loose-piece charge {formatINR(charge)}</span>
        </>
      ) : null}
    </p>
  );
}

/** Which price a line carries, in the words staff use with a customer. */
const rateName = (gstInclusive: boolean) => (gstInclusive ? 'Retail price' : 'Dealer price');

/** Draft: every line is editable and saves itself a moment after you stop typing. */
export function EditableLines({ orderId, items, gstInclusive }: { orderId: string; items: OrderLine[]; gstInclusive: boolean }) {
  if (items.length === 0) {
    return (
      <div className="rounded-panel border border-line bg-surface px-6 py-12 text-center">
        <p className="font-display text-[24px] leading-[1.1]">No products yet</p>
        <p className="mt-2 text-[15px] text-muted">Add products from the catalogue. They appear here with today’s price.</p>
      </div>
    );
  }
  return (
    <ul className="flex flex-col gap-3.5">
      {items.map((l) => (
        // keyed by rate too: a price update remounts the row, so its quantity and discount fields start from the new line
        <li key={`${l.id}:${l.base}`}>
          <EditableLine orderId={orderId} line={l} gstInclusive={gstInclusive} />
        </li>
      ))}
    </ul>
  );
}

function EditableLine({ orderId, line, gstInclusive }: { orderId: string; line: OrderLine; gstInclusive: boolean }) {
  const router = useRouter();
  const [qty, setQty] = useState(line.requestedQty);
  const [type, setType] = useState<DiscountType>(line.discountType ?? 'PERCENT');
  const [value, setValue] = useState(line.discountValue > 0 ? String(line.discountValue) : '');
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const first = useRef(true);
  const reverting = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveKey = `line:${line.id}`;
  useEffect(() => () => setPendingSave(saveKey, false), [saveKey]);
  const [removing, setRemoving] = useState(false);
  const [discounting, setDiscounting] = useState(line.discountValue > 0);
  const discountId = useId();
  useEffect(() => {
    if (!removing) return;
    const t = setTimeout(() => setRemoving(false), 5000);
    return () => clearTimeout(t);
  }, [removing]);

  const discount = value === '' ? 0 : Number(value);
  const problem = Number.isFinite(discount) ? discountError(line.base, type, discount) : 'Enter a number.';
  // The discount priced on screen is always the stored one: a new one appears once the server has accepted it, so a figure
  // the salesperson may not give is never shown, even for a moment. Quantity follows the taps.
  const fig = lineFigures({ base: line.base, qty: problem ? line.requestedQty : qty, discountType: line.discountType, discountValue: line.discountValue, gstRate: line.gstRate, gstInclusive });

  // follows the taps, like the line amount; the server writes the same figure
  const loose = loosePiece({ base: line.base, qty: problem ? line.requestedQty : qty, packQty: line.packQty, pct: line.loosePct });

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (reverting.current) {
      reverting.current = false; // the fields were just put back to what is stored: nothing to save, and the reason stays up
      return;
    }
    // a field showing a problem holds the quotation too: what is on screen is not what would be issued
    setPendingSave(saveKey, true);
    if (problem) return;
    setState('saving');
    setError(null);
    const t = setTimeout(async () => {
      timer.current = null;
      const r = await patchOrder(orderId, { op: 'update_item', item_id: line.id, qty, discount_type: discount > 0 ? type : null, discount_value: discount > 0 ? discount : 0 });
      setPendingSave(saveKey, false);
      if (!r.ok) {
        setState('error');
        setError(r.error);
        // Refused (a discount over the limit, say): put the fields back, so the line never looks as if it had been applied.
        const savedType = line.discountType ?? 'PERCENT';
        const savedValue = line.discountValue > 0 ? String(line.discountValue) : '';
        if (qty !== line.requestedQty || type !== savedType || value !== savedValue) {
          reverting.current = true;
          setQty(line.requestedQty);
          setType(savedType);
          setValue(savedValue);
        }
        return;
      }
      setState('saved');
      router.refresh();
    }, 600);
    timer.current = t;
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qty, type, value]);

  async function remove() {
    // a quantity or discount still waiting to save is dropped with the line
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setPendingSave(saveKey, false);
    const r = await patchOrder(orderId, { op: 'remove_item', item_id: line.id });
    if (!r.ok) {
      setState('error');
      return setError(r.error);
    }
    router.refresh();
  }

  const stuck = Boolean(line.unavailable || line.outOfStock);
  // Promo lines cap quantity at what this draft already holds plus what remains on the shelf.
  const maxQty = line.isPromo ? Math.max(1, (line.promoReservedQty ?? line.requestedQty) + (line.promoRemainingStock ?? 0)) : 9999;
  const saveNote = problem || error ? null : state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : null;

  return (
    <div className={cn('rounded-card border bg-surface p-4 sm:p-5', stuck ? 'border-danger/40' : 'border-line')}>
      {stuck ? <StuckNotice orderId={orderId} line={line} onRemove={() => void remove()} /> : null}
      <div className="flex gap-3.5">
        <Thumb url={line.imageUrl} name={line.name} />
        <div className="min-w-0 flex-1">
          <p className="leading-snug font-semibold break-words text-ink">{line.name}</p>
          <p className="mt-0.5 text-sm text-ink-2">{line.color ? colourLabel(line.color) : null}</p>
          <p className="mt-0.5 text-[13px] text-muted">
            Code <span className="tabular-nums">{line.sku}</span>
          </p>
        </div>
        {stuck ? null : (
          <button
            type="button"
            onClick={() => (removing ? remove() : setRemoving(true))}
            aria-label={removing ? `Confirm removal of ${line.name}` : `Remove ${line.name}`}
            className={cn(
              '-mt-2 -mr-2 flex shrink-0 items-center justify-center rounded-full text-sm font-semibold transition-colors',
              removing ? 'h-11 bg-danger/[0.08] px-3.5 text-danger' : 'size-11 text-muted hover:bg-ink/5 hover:text-danger',
            )}
          >
            {removing ? 'Remove' : <Trash2 className="size-5" aria-hidden />}
          </button>
        )}
      </div>

      <p className="mt-3 text-sm text-ink-2 tabular-nums">
        {rateName(gstInclusive)} <span className="font-semibold text-ink">{formatINR(line.base)}</span> each, {gstInclusive ? 'GST included' : `+ GST ${line.gstRate}%`}
      </p>

      <div className="mt-3 flex items-center justify-between gap-3">
        <div className="inline-flex shrink-0 items-center rounded-full border border-field bg-surface focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15" role="group" aria-label={`Quantity of ${line.name}`}>
          <button type="button" aria-label="One fewer" disabled={qty <= 1} onClick={() => setQty((q) => Math.max(1, q - 1))} className="press flex size-11 items-center justify-center rounded-full hover:bg-ink/5 disabled:opacity-35">
            <Minus className="size-4" />
          </button>
          <input
            aria-label="Quantity"
            name="qty"
            autoComplete="off"
            spellCheck={false}
            inputMode="numeric"
            value={qty}
            onChange={(e) => {
              const n = Math.floor(Number(e.target.value.replace(/\D/g, '')));
              setQty(Number.isFinite(n) && n > 0 ? Math.min(maxQty, n) : 1);
            }}
            className="h-11 w-12 bg-transparent text-center text-base font-semibold tabular-nums"
          />
          <button type="button" aria-label="One more" disabled={stuck || qty >= maxQty} onClick={() => setQty((q) => Math.min(maxQty, q + 1))} className="press flex size-11 items-center justify-center rounded-full hover:bg-ink/5 disabled:opacity-35">
            <Plus className="size-4" />
          </button>
        </div>
        <div className="above-mark min-w-0 text-right">
          <p key={fig.netTotal} className="tick-in text-lg leading-tight font-semibold text-ink tabular-nums">
            {formatINR(fig.netTotal)}
          </p>
          {fig.discountPerUnit > 0 ? <p className="mt-0.5 text-[13px] text-muted tabular-nums">{formatINR(fig.netUnit)} each after discount</p> : null}
        </div>
      </div>

      <LooseNote qty={problem ? line.requestedQty : qty} packQty={line.packQty} charge={loose.looseSurcharge} className="mt-2.5" />
      {line.isPromo ? (
        <p className="mt-1.5 text-[13px] text-ink-2 tabular-nums">
          {(line.promoReservedQty ?? 0) > 0 ? 'Promotions · Reserved' : 'Promotions'}
          {' · '}
          {(line.promoRemainingStock ?? 0) > 0 ? `${line.promoRemainingStock} more left` : 'last pieces held'}
        </p>
      ) : null}

      {discounting ? (
        <div className="mt-3 flex items-center gap-2 border-t border-line pt-3">
          <label htmlFor={discountId} className="mr-auto text-sm font-medium text-ink-2">
            Discount
          </label>
          <div role="group" aria-label="Discount type" className={cn('inline-flex', TRAY)}>
            {(['PERCENT', 'FIXED'] as const).map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={type === t}
                aria-label={t === 'PERCENT' ? 'Percentage' : 'Rupees off each'}
                onClick={() => setType(t)}
                className={cn('hit-44 relative h-9 w-11 rounded-full text-sm font-semibold transition-colors', type === t ? 'bg-surface text-ink shadow-sm ring-1 ring-line-strong/70' : 'text-ink-2 hover:text-ink')}
              >
                {t === 'PERCENT' ? '%' : '₹'}
              </button>
            ))}
          </div>
          <input
            id={discountId}
            aria-invalid={Boolean(problem)}
            name="discount"
            autoComplete="off"
            spellCheck={false}
            inputMode="decimal"
            placeholder="0"
            value={value}
            onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, '').slice(0, 10))}
            className={cn(
              'h-11 w-24 rounded-full border bg-surface px-4 text-base tabular-nums transition-[border-color,box-shadow] focus-visible:border-primary focus-visible:shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_14%,transparent)] focus-visible:outline-none',
              problem ? 'border-danger' : 'border-field',
            )}
          />
        </div>
      ) : (
        <button type="button" onClick={() => setDiscounting(true)} className="-mb-2 inline-flex min-h-11 items-center text-sm font-medium text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink">
          Add discount
        </button>
      )}

      <p className={cn('text-[13px] empty:hidden', problem || error || saveNote ? 'mt-2' : 'sr-only')} role="status" aria-live="polite">
        {problem || error ? <span className="text-danger">{problem || error}</span> : saveNote ? <span className="text-muted">{saveNote}</span> : null}
      </p>
    </div>
  );
}

/** Why a line holds the quotation back, and the two ways on: another colour of the same product, or taking it off. */
function StuckNotice({ orderId, line, onRemove }: { orderId: string; line: OrderLine; onRemove: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const colours = line.otherColours ?? [];

  async function change(id: string, name: string) {
    setBusy(id);
    setError(null);
    const r = await patchOrder(orderId, { op: 'change_colour', item_id: line.id, variant_id: id });
    if (!r.ok) {
      setBusy(null);
      return setError(r.error);
    }
    showFlash(`Changed to ${name}`);
    router.refresh();
  }

  return (
    <div role="status" className="mb-4 rounded-panel bg-danger/[0.05] p-3.5">
      <p className="text-sm font-semibold text-danger">
        {line.color && colours.length ? colourLabel(line.color) : line.name} is {line.unavailable ? 'no longer available' : 'out of stock'}
      </p>
      {open ? (
        <div className="mt-2">
          <p className="text-[13px] text-ink-2">In stock now. Quantity and discount stay the same.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {colours.map((c) => (
              <button
                key={c.id}
                type="button"
                disabled={busy !== null}
                onClick={() => void change(c.id, c.name)}
                className="press-sm inline-flex min-h-11 items-center gap-2 rounded-full border border-line-strong bg-surface py-1 pr-4 pl-2.5 text-sm font-medium text-ink transition-colors hover:bg-tint disabled:text-muted"
              >
                {busy === c.id ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <ColourSwatch hex={c.hex} size="chip" />}
                {c.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div className="mt-2.5 flex flex-wrap gap-2">
        {open ? (
          <Button type="button" variant="outline" disabled={busy !== null} onClick={() => setOpen(false)}>
            Keep as it is
          </Button>
        ) : (
          <>
            {colours.length ? (
              <Button type="button" variant="outline" onClick={() => setOpen(true)}>
                Change colour
              </Button>
            ) : null}
            <Button type="button" variant="ghost" onClick={onRemove}>
              Remove
            </Button>
          </>
        )}
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-[13px] text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Quotation and PI: lines as they appear on the document. */
export function ReadOnlyLines({ items, showRequested, gstInclusive }: { items: OrderLine[]; showRequested: boolean; gstInclusive: boolean }) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
      {items.map((l) => {
        const short = showRequested && l.verifiedQty != null && l.verifiedQty < l.requestedQty;
        return (
          <li key={l.id} className="flex items-start gap-3.5 p-4 sm:p-5">
            <Thumb url={l.imageUrl} name={l.name} />
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0 leading-snug font-semibold break-words text-ink">{l.name}</p>
                <p className={cn('above-mark shrink-0 text-[15px] leading-snug font-semibold text-ink tabular-nums', l.qty === 0 && 'text-muted line-through')}>
                  {formatINR(gstInclusive ? lineFigures({ base: l.base, qty: l.qty, discountType: l.discountType, discountValue: l.discountValue, gstRate: l.gstRate }).netTotal : l.lineTotal)}
                </p>
              </div>
              <p className="mt-0.5 text-sm text-muted">
                {l.color ? `${colourLabel(l.color)} · ` : ''}
                <span className="whitespace-nowrap tabular-nums">{l.sku}</span>
              </p>
              <div className="mt-1.5 flex items-baseline justify-between gap-3 text-muted">
                <p className="min-w-0 text-sm tabular-nums">
                  <span className="whitespace-nowrap">
                    {l.qty} × {formatINR(l.netUnit)}
                  </span>
                  {/* the space stays outside the span, or the two never break apart on a phone */}
                  {l.discountValue > 0 ? <> <span className="whitespace-nowrap">· {discountLabel(l)}</span></> : null}
                </p>
                <p className="shrink-0 text-[13px]">{gstBasisLabel(gstInclusive, l.gstRate)}</p>
              </div>
              <LooseNote qty={l.qty} packQty={l.packQty} charge={l.looseSurcharge} className="mt-1" />
              {short ? (
                <p className="mt-1 text-[13px] font-semibold text-accent-strong tabular-nums">
                  Only {l.verifiedQty} of {l.requestedQty} in stock
                </p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
