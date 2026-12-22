'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ImageOff, Minus, Plus, Trash2 } from 'lucide-react';
import { Alert } from '@/components/ui/card';
import { cartonLabel } from '@/lib/carton';
import { discountError, formatRupees, gstBasisLabel, lineFigures, loosePiece, type DiscountType } from '@/lib/money';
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

const discountLabel = (l: OrderLine) => (l.discountValue > 0 ? (l.discountType === 'PERCENT' ? `${l.discountValue}% off` : `${formatRupees(l.discountValue)} off each`) : 'No discount');

/** How a dealer-price line splits into cartons, and what the loose pieces carry. Nothing when the quantity fills cartons. */
function LooseNote({ qty, packQty, charge, className }: { qty: number; packQty: number | null; charge: number; className?: string }) {
  const split = cartonLabel(qty, packQty);
  if (!split) return null;
  return (
    <p className={cn('text-xs text-pretty text-ink-2 tabular-nums', className)}>
      {split}
      {charge > 0 ? (
        <>
          {' · '}
          <span className="whitespace-nowrap">Loose-piece charge {formatRupees(charge)}</span>
        </>
      ) : null}
    </p>
  );
}

/** Draft: every line is editable and saves itself a moment after you stop typing. */
export function EditableLines({ orderId, items, gstInclusive }: { orderId: string; items: OrderLine[]; gstInclusive: boolean }) {
  if (items.length === 0) {
    return (
      <div className="rounded-panel border border-line bg-surface px-6 py-12 text-center">
        <p className="font-display text-[24px] leading-tight font-medium">This draft is empty.</p>
        <p className="mt-2 text-sm text-muted">Open a product and use Add to quote.</p>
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

  return (
    <div className={cn('rounded-card border bg-surface p-4 sm:p-5', line.unavailable ? 'border-danger/40' : 'border-line')}>
      {line.unavailable ? (
        <Alert tone="error" className="mb-3.5">
          {line.name} is no longer in the catalogue. Remove it to create the quotation.
        </Alert>
      ) : line.outOfStock ? (
        <Alert tone="error" className="mb-3.5">
          {line.name} is out of stock. Remove it to create the quotation.
        </Alert>
      ) : null}
      <div className="flex gap-3.5">
        <Thumb url={line.imageUrl} name={line.name} />
        <div className="min-w-0 flex-1">
          <p className="leading-snug font-semibold text-ink">{line.name}</p>
          <p className="mt-0.5 text-sm text-muted">
            {line.color ? `${line.color}, ` : ''}
            <span className="tracking-[0.04em] tabular-nums">{line.sku}</span>
          </p>
          <p className="mt-1 text-sm text-muted tabular-nums">
            Rate {formatRupees(line.base)} · {gstBasisLabel(gstInclusive, line.gstRate)}
          </p>
        </div>
        <button
          type="button"
          onClick={() => (removing ? remove() : setRemoving(true))}
          aria-label={removing ? `Tap again to remove ${line.name}` : `Remove ${line.name}`}
          className={cn(
            'flex shrink-0 items-center justify-center rounded-full text-sm font-semibold transition-colors',
            removing ? 'h-11 bg-danger/[0.08] px-3.5 text-danger' : 'size-11 text-muted hover:bg-ink/5 hover:text-danger',
          )}
        >
          {removing ? 'Remove?' : <Trash2 className="size-[18px]" aria-hidden />}
        </button>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-3.5">
        <div className="inline-flex items-center rounded-full border border-field bg-surface focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15" role="group" aria-label={`Quantity of ${line.name}`}>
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
              setQty(Number.isFinite(n) && n > 0 ? Math.min(9999, n) : 1);
            }}
            className="w-12 bg-transparent text-center font-semibold tabular-nums"
          />
          <button type="button" aria-label="One more" disabled={line.unavailable} onClick={() => setQty((q) => Math.min(9999, q + 1))} className="press flex size-11 items-center justify-center rounded-full hover:bg-ink/5 disabled:opacity-35">
            <Plus className="size-4" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-ink-2" aria-hidden>
            Discount
          </span>
          <div role="group" aria-label="Discount type" className="inline-flex rounded-full border border-line-strong bg-surface p-0.5">
            {(['PERCENT', 'FIXED'] as const).map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={type === t}
                aria-label={t === 'PERCENT' ? 'Percentage' : 'Flat rupees'}
                onClick={() => setType(t)}
                className={cn('h-10 w-10 rounded-full text-sm font-semibold transition-colors', type === t ? 'bg-primary text-on-primary' : 'text-muted hover:text-ink')}
              >
                {t === 'PERCENT' ? '%' : '₹'}
              </button>
            ))}
          </div>
          <input
            aria-label={`Discount for ${line.name}`}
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

        <div className="ml-auto min-w-0 text-right">
          <p className="text-xs text-muted tabular-nums">
            {formatRupees(fig.netUnit)} each{fig.discountPerUnit > 0 ? `, ${formatRupees(fig.discountPerUnit)} off` : ''}
          </p>
          <p key={fig.netTotal} className="tick-in text-lg font-semibold text-ink tabular-nums">{formatRupees(fig.netTotal)}</p>
        </div>
      </div>

      <LooseNote qty={problem ? line.requestedQty : qty} packQty={line.packQty} charge={loose.looseSurcharge} className="mt-2.5" />

      <p className="mt-1.5 min-h-4 text-xs" role="status" aria-live="polite">
        {problem ? <span className="text-danger">{problem}</span> : error ? <span className="text-danger">{error}</span> : state === 'saving' ? <span className="text-muted">Saving…</span> : state === 'saved' ? <span className="text-muted">Saved</span> : null}
      </p>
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
              <p className="leading-snug font-semibold text-ink">{l.name}</p>
              <p className="mt-0.5 text-sm text-muted">
                {l.color ? `${l.color}, ` : ''}
                <span className="tracking-[0.04em] tabular-nums">{l.sku}</span>
              </p>
              <p className="mt-1.5 text-sm text-muted tabular-nums">
                {l.qty} × {formatRupees(l.netUnit)}
                {l.discountValue > 0 ? `, ${discountLabel(l)}` : ''}
              </p>
              <LooseNote qty={l.qty} packQty={l.packQty} charge={l.looseSurcharge} className="mt-1" />
              {short ? (
                <p className="mt-1 text-xs font-semibold text-accent-strong tabular-nums">
                  Only {l.verifiedQty} of {l.requestedQty} in stock
                </p>
              ) : null}
            </div>
            <div className="shrink-0 text-right">
              <p className={cn('text-[15px] font-semibold text-ink tabular-nums', l.qty === 0 && 'text-muted line-through')}>
                {formatRupees(gstInclusive ? lineFigures({ base: l.base, qty: l.qty, discountType: l.discountType, discountValue: l.discountValue, gstRate: l.gstRate }).netTotal : l.lineTotal)}
              </p>
              <p className="text-[11px] text-muted">{gstBasisLabel(gstInclusive, l.gstRate)}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
