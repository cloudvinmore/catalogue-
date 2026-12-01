'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, FilePlus2, Lock, Minus, PackageCheck, Plus, Undo2 } from 'lucide-react';
import { ConfirmButton } from '@/components/confirm-button';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/form';
import { patchOrder } from '@/lib/orders-client';
import { B2B_QUOTE_REMINDER, type OrderLine } from '@/lib/orders-shared';
import type { GstType } from '@/lib/money';
import { cn } from '@/lib/utils';

/** One operation against the order; refreshes the server-rendered page when it succeeds. */
function useOp(orderId: string) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function run(name: string, body: Record<string, unknown>, after?: (data: Record<string, unknown>) => void) {
    setBusy(name);
    setError(null);
    const r = await patchOrder(orderId, body);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    if (after) after(r.data);
    else router.refresh();
  }
  return { run, busy, error, router };
}

const ErrorLine = ({ error }: { error: string | null }) =>
  error ? (
    <p role="alert" className="text-sm text-danger">
      {error}
    </p>
  ) : null;

/* ---------------------------------------------------------------- GST split */

export function GstToggle({ orderId, gstType, editable, gstin }: { orderId: string; gstType: GstType; editable: boolean; gstin: string | null }) {
  const { run, busy, error } = useOp(orderId);
  const options: [GstType, string, string][] = [
    ['INTRA_STATE', 'Within Kerala', 'CGST + SGST'],
    ['INTER_STATE', 'Another state', 'IGST'],
  ];
  if (!editable) {
    const o = options.find((x) => x[0] === gstType)!;
    return (
      <p className="text-sm text-muted">
        {o[1]}: {o[2]}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <p id="gst-label" className="text-sm font-medium">
        GST
      </p>
      <div role="group" aria-labelledby="gst-label" className="grid grid-cols-2 gap-2">
        {options.map(([k, label, sub]) => (
          <button
            key={k}
            type="button"
            aria-pressed={gstType === k}
            disabled={busy !== null}
            onClick={() => gstType !== k && run('gst', { op: 'set_gst', gst_type: k })}
            className={cn('rounded-xl border p-3 text-left transition-colors', gstType === k ? 'border-primary bg-primary text-on-primary' : 'border-line-strong hover:border-primary')}
          >
            <span className="block text-sm font-semibold">{label}</span>
            <span className={cn('block text-xs', gstType === k ? 'text-white/75' : 'text-muted')}>{sub}</span>
          </button>
        ))}
      </div>
      <p className="text-xs text-muted">{gstin ? `Chosen from the GSTIN (${gstin.slice(0, 2)}). Change it if the goods ship to another state.` : 'No GSTIN on file, so Kerala is assumed.'}</p>
      <ErrorLine error={error} />
    </div>
  );
}

/* ---------------------------------------------------------------- notes */

export function NotesField({ orderId, notes }: { orderId: string; notes: string | null }) {
  const { run, busy, error } = useOp(orderId);
  const [value, setValue] = useState(notes ?? '');
  const [saved, setSaved] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="order-notes" className="text-sm font-medium">
        Order and packing notes
      </label>
      <Textarea
        id="order-notes"
        name="order-notes"
        autoComplete="off"
        rows={3}
        maxLength={1000}
        value={value}
        placeholder="Delivery floor, packing, anything the warehouse should know…"
        onChange={(e) => {
          setValue(e.target.value);
          setSaved(false);
        }}
        onBlur={() => {
          if (value.trim() !== (notes ?? '').trim()) run('notes', { op: 'set_notes', notes: value.trim() }, () => setSaved(true));
        }}
      />
      <p className="min-h-4 text-xs text-muted" role="status" aria-live="polite">
        {busy ? 'Saving…' : saved ? 'Saved' : ''}
      </p>
      <ErrorLine error={error} />
    </div>
  );
}

/* ---------------------------------------------------------------- draft: two output paths */

export function DraftActions({ orderId, hasItems, isB2B }: { orderId: string; hasItems: boolean; isB2B: boolean }) {
  const { run, busy, error } = useOp(orderId);
  const [remind, setRemind] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 md:grid-cols-2">
        <section className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
          <div>
            <h3 className="font-semibold">Quotation</h3>
            <p className="text-sm text-muted">A price sheet for the customer. No stock check needed.</p>
          </div>
          {remind ? (
            <div className="flex flex-col gap-3">
              <p role="status" className="rounded-xl border border-line bg-paper p-3 text-sm">
                {B2B_QUOTE_REMINDER}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => run('quote', { op: 'quote' })} disabled={busy !== null}>
                  <FilePlus2 /> Generate quotation
                </Button>
                <Button variant="ghost" onClick={() => setRemind(false)}>
                  Not now
                </Button>
              </div>
            </div>
          ) : (
            <Button className="self-start" disabled={!hasItems || busy !== null} onClick={() => (isB2B ? setRemind(true) : run('quote', { op: 'quote' }))}>
              <FilePlus2 /> Generate quotation
            </Button>
          )}
        </section>

        <section className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
          <div>
            <h3 className="font-semibold">Proforma invoice</h3>
            <p className="text-sm text-muted">A firm order. Stock is checked by hand before the PI is locked.</p>
          </div>
          <Button variant="outline" className="self-start" disabled={!hasItems || busy !== null} onClick={() => run('stock', { op: 'request_stock' })}>
            <PackageCheck /> Verify stock for PI
          </Button>
        </section>
      </div>
      {!hasItems ? <p className="text-sm text-muted">Add at least one item to continue.</p> : null}
      <ErrorLine error={error} />
      <div>
        <ConfirmButton variant="ghost" size="sm" confirmLabel="Tap again to cancel this draft" busy={busy === 'cancel'} onConfirm={() => run('cancel', { op: 'cancel' })}>
          Cancel draft
        </ConfirmButton>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- stock verification gate */

export function StockCheckPanel({ orderId, items, stockNotes }: { orderId: string; items: OrderLine[]; stockNotes: string | null }) {
  const { run, busy, error } = useOp(orderId);
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(items.map((i) => [i.id, i.verifiedQty ?? i.requestedQty])));
  const [notes, setNotes] = useState(stockNotes ?? '');
  const short = items.filter((i) => (qty[i.id] ?? 0) < i.requestedQty).length;
  const none = items.every((i) => (qty[i.id] ?? 0) === 0);

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-4 md:p-5" aria-labelledby="stock-title">
      <h2 id="stock-title" className="text-lg font-semibold text-balance">
        Check stock
      </h2>
      <ul className="divide-y divide-line rounded-xl border border-line">
        {items.map((i) => {
          const v = qty[i.id] ?? 0;
          return (
            <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-3">
              <div className="min-w-0 flex-1 basis-48">
                <p className="font-medium">{i.name}</p>
                <p className="text-sm text-muted">
                  {i.color ? `${i.color}, ` : ''}
                  <span className="tabular-nums tracking-[0.03em]">{i.sku}</span>
                </p>
              </div>
              <p className="text-sm text-muted tabular-nums">Wanted {i.requestedQty}</p>
              <div className="inline-flex items-center rounded-full border border-line-strong focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15" role="group" aria-label={`In stock: ${i.name}`}>
                <button type="button" aria-label="One fewer" disabled={v <= 0} onClick={() => setQty((q) => ({ ...q, [i.id]: Math.max(0, v - 1) }))} className="flex size-10 items-center justify-center rounded-full hover:bg-ink/5 disabled:opacity-35">
                  <Minus className="size-4" />
                </button>
                <input
                  aria-label="Quantity in stock"
                  name="in-stock"
                  autoComplete="off"
                  spellCheck={false}
                  inputMode="numeric"
                  value={v}
                  onChange={(e) => {
                    const n = Math.floor(Number(e.target.value.replace(/\D/g, '')));
                    setQty((q) => ({ ...q, [i.id]: Number.isFinite(n) ? Math.min(i.requestedQty, n) : 0 }));
                  }}
                  className={cn('w-12 bg-transparent text-center font-semibold tabular-nums', v < i.requestedQty && 'text-accent-strong')}
                />
                <button type="button" aria-label="One more" disabled={v >= i.requestedQty} onClick={() => setQty((q) => ({ ...q, [i.id]: Math.min(i.requestedQty, v + 1) }))} className="flex size-10 items-center justify-center rounded-full hover:bg-ink/5 disabled:opacity-35">
                  <Plus className="size-4" />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="stock-notes" className="text-sm font-medium">
          Stock notes
        </label>
        <Textarea id="stock-notes" name="stock-notes" autoComplete="off" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="For example: 2 sets arriving Friday…" />
      </div>
      {short > 0 ? <p className="text-sm font-medium text-accent-strong">{short} {short === 1 ? 'item is' : 'items are'} short. The PI will use the quantities you confirm here.</p> : null}
      <ErrorLine error={error} />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={busy !== null || none}
          onClick={() => run('confirm', { op: 'confirm_stock', items: items.map((i) => ({ id: i.id, verified_qty: qty[i.id] ?? 0 })), notes })}
        >
          <Check /> Confirm stock verified
        </Button>
        <Button variant="ghost" disabled={busy !== null} onClick={() => run('reopen', { op: 'reopen' })}>
          <Undo2 /> Back to draft
        </Button>
        <Button disabled aria-describedby="lock-hint" variant="outline" className="ml-auto">
          <Lock /> Lock and generate PI
        </Button>
      </div>
      <p id="lock-hint" className="text-xs text-muted">
        Locking opens once stock is confirmed.
      </p>
    </section>
  );
}

export function StockVerifiedPanel({ orderId, verifiedBy, verifiedAt, stockNotes }: { orderId: string; verifiedBy: string | null; verifiedAt: string | null; stockNotes: string | null }) {
  const { run, busy, error } = useOp(orderId);
  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-ok/30 bg-ok/5 p-4 md:p-5" aria-labelledby="verified-title">
      <div>
        <h2 id="verified-title" className="flex items-center gap-2 text-lg font-semibold text-ok">
          Stock verified
        </h2>
        <p className="text-sm text-ink">
          {verifiedBy ? `By ${verifiedBy}` : 'Verified'}
          {verifiedAt ? `, ${new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(verifiedAt))}` : ''}
        </p>
        {stockNotes ? <p className="mt-1 text-sm text-muted">{stockNotes}</p> : null}
      </div>
      <p className="text-sm">Locking assigns the PI number and freezes the items and totals. Changes after this need a new revision.</p>
      <ErrorLine error={error} />
      <div className="flex flex-wrap gap-2">
        <ConfirmButton confirmLabel="Tap again to lock the PI" busy={busy === 'lock'} onConfirm={() => run('lock', { op: 'lock' })}>
          <Lock /> Lock and generate PI
        </ConfirmButton>
        <Button variant="ghost" disabled={busy !== null} onClick={() => run('reopen', { op: 'reopen' })}>
          <Undo2 /> Back to draft
        </Button>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- sent / locked documents */

export function DocActions({ orderId, canRevise, canCancel, kind }: { orderId: string; canRevise: boolean; canCancel: boolean; kind: 'QUOTATION' | 'PI' }) {
  const { run, busy, error, router } = useOp(orderId);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {canRevise ? (
          <Button variant="outline" disabled={busy !== null} onClick={() => run('revise', { op: 'revise' }, (d) => router.push(`/orders/${d.id as string}`))}>
            <FilePlus2 /> {kind === 'QUOTATION' ? 'Revise or convert to PI' : 'Create new revision'}
          </Button>
        ) : null}
        {canCancel ? (
          <ConfirmButton variant="ghost" confirmLabel={`Tap again to cancel this ${kind === 'PI' ? 'PI' : 'quotation'}`} busy={busy === 'cancel'} onConfirm={() => run('cancel', { op: 'cancel' })}>
            Cancel {kind === 'PI' ? 'PI' : 'quotation'}
          </ConfirmButton>
        ) : null}
      </div>
      {canRevise ? <p className="text-xs text-muted">{kind === 'PI' ? 'A revision copies the items into a new draft. This PI stays exactly as issued.' : 'This copies the items into a new draft, so you can change them or take it down the PI path.'}</p> : null}
      <ErrorLine error={error} />
    </div>
  );
}
