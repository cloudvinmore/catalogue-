'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Check, FilePlus2, Lock, Minus, PackageCheck, Plus, TriangleAlert, Truck, Undo2 } from 'lucide-react';
import { ConfirmButton } from '@/components/confirm-button';
import { Button, buttonVariants } from '@/components/ui/button';
import { Textarea } from '@/components/ui/form';
import { patchOrder } from '@/lib/orders-client';
import { showFlash } from '@/components/flash';
import { ErrorNotice } from '@/components/ui/notice';
import { B2B_QUOTE_REMINDER, type OrderLine } from '@/lib/orders-shared';
import type { GstType } from '@/lib/money';
import { cn } from '@/lib/utils';

/** What each finished step confirms, with the next thing to do. The page re-renders with the new status underneath. */
const DONE: Record<string, string> = {
  quote: 'Quotation issued. Download or share the PDF next.',
  stock: 'Sent for stock check. The PI can be locked once stock is verified.',
  confirm: 'Stock verified. Lock the PI next.',
  lock: 'PI locked. Download the PDF or send a payment link next.',
  deliver: 'Marked delivered. Return or damage claims can now be logged.',
  cancel: 'Cancelled. It stays in the list for the record.',
  reopen: 'Back to draft. Change the items, then send it again.',
};

/** What a failed step was, in words, for the error heading. */
const FAILED: Record<string, string> = {
  quote: 'Quotation was not issued',
  stock: 'Stock check was not requested',
  confirm: 'Stock was not confirmed',
  lock: 'PI was not locked',
  deliver: 'Not marked delivered',
  cancel: 'Not cancelled',
  revise: 'Revision was not created',
  reopen: 'Not reopened',
  gst: 'GST type was not changed',
  notes: 'Notes were not saved',
};

/** One operation against the order; refreshes the server-rendered page when it succeeds. */
function useOp(orderId: string) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function run(name: string, body: Record<string, unknown>, after?: (data: Record<string, unknown>) => void) {
    setBusy(name);
    setError(null);
    setFailedOp(name);
    const r = await patchOrder(orderId, body);
    setBusy(null);
    if (!r.ok) return setError(r.error === 'No connection. Try again.' ? 'The connection dropped before the server answered. Reconnect, then check the status above before trying again.' : r.error);
    if (DONE[name]) showFlash(DONE[name]);
    if (after) after(r.data);
    else router.refresh();
  }
  const [failedOp, setFailedOp] = useState<string | null>(null);
  return { run, busy, error, router, failedOp };
}

/** The server's reason (status rules, locks) plus the step name; no automatic retry, because these steps change the document. */
const ErrorLine = ({ error, op }: { error: string | null; op?: string | null }) =>
  error ? <ErrorNotice title={(op && FAILED[op]) || 'That step did not go through'}>{error}</ErrorNotice> : null;

/* ---------------------------------------------------------------- GST split */

export function GstToggle({ orderId, gstType, editable, gstin }: { orderId: string; gstType: GstType; editable: boolean; gstin: string | null }) {
  const { run, busy, error, failedOp } = useOp(orderId);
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
    <div className="flex flex-col gap-2.5">
      <p id="gst-label" className="text-[13px] font-semibold text-ink-2">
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
            className={cn(
              'rounded-card border p-3 text-left transition-colors',
              gstType === k ? 'border-primary bg-primary text-on-primary' : 'border-line-strong bg-surface text-ink hover:border-primary/50 hover:bg-tint/40',
            )}
          >
            <span className="block text-sm font-semibold">{label}</span>
            <span className={cn('mt-0.5 block text-xs', gstType === k ? 'text-on-primary/80' : 'text-muted')}>{sub}</span>
          </button>
        ))}
      </div>
      <p className="text-xs leading-relaxed text-muted tabular-nums">
        {gstin ? `Chosen from the GSTIN (${gstin.slice(0, 2)}). Change it if the goods ship to another state.` : 'No GSTIN on file, so Kerala is assumed.'}
      </p>
      <ErrorLine error={error} op={failedOp} />
    </div>
  );
}

/* ---------------------------------------------------------------- notes */

export function NotesField({ orderId, notes }: { orderId: string; notes: string | null }) {
  const { run, busy, error, failedOp } = useOp(orderId);
  const [value, setValue] = useState(notes ?? '');
  const [saved, setSaved] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="order-notes" className="text-[13px] font-semibold text-ink-2">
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
      <ErrorLine error={error} op={failedOp} />
    </div>
  );
}

/* ---------------------------------------------------------------- draft: two output paths */

export function DraftActions({ orderId, hasItems, isB2B }: { orderId: string; hasItems: boolean; isB2B: boolean }) {
  const { run, busy, error, failedOp } = useOp(orderId);
  const [remind, setRemind] = useState(false);
  return (
    <div className="flex flex-col gap-3.5">
      <div className="grid gap-3.5 md:grid-cols-2">
        <section className="flex flex-col justify-between gap-4 rounded-card border border-line bg-surface p-5 sm:p-6">
          <div>
            <h3 className="font-display text-[22px] leading-tight font-medium tracking-[-0.01em]">Quotation</h3>
            <p className="mt-1 text-sm leading-relaxed text-muted">A price sheet for the customer. No stock check needed.</p>
          </div>
          {remind ? (
            <div className="flex flex-col gap-3">
              <p role="status" className="rounded-panel border border-line bg-tint/50 p-3.5 text-sm leading-relaxed text-ink-2">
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

        <section className="flex flex-col justify-between gap-4 rounded-card border border-line bg-surface p-5 sm:p-6">
          <div>
            <h3 className="font-display text-[22px] leading-tight font-medium tracking-[-0.01em]">Proforma invoice</h3>
            <p className="mt-1 text-sm leading-relaxed text-muted">A firm order. Stock is checked by hand before the PI is locked.</p>
          </div>
          <Button variant="outline" className="self-start" disabled={!hasItems || busy !== null} onClick={() => run('stock', { op: 'request_stock' })}>
            <PackageCheck /> Verify stock for PI
          </Button>
        </section>
      </div>
      {!hasItems ? <p className="text-sm text-muted">Add at least one item to continue.</p> : null}
      <ErrorLine error={error} op={failedOp} />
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
  const { run, busy, error, failedOp } = useOp(orderId);
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(items.map((i) => [i.id, i.verifiedQty ?? i.requestedQty])));
  const [notes, setNotes] = useState(stockNotes ?? '');
  const short = items.filter((i) => (qty[i.id] ?? 0) < i.requestedQty).length;
  const none = items.every((i) => (qty[i.id] ?? 0) === 0);

  return (
    <section className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5 sm:p-6" aria-labelledby="stock-title">
      <h2 id="stock-title" className="font-display text-[24px] leading-tight font-medium tracking-[-0.01em] text-balance">
        Check stock
      </h2>
      <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line">
        {items.map((i) => {
          const v = qty[i.id] ?? 0;
          return (
            <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-4 py-3.5">
              <div className="min-w-0 flex-1 basis-48">
                <p className="font-semibold text-ink">{i.name}</p>
                <p className="mt-0.5 text-sm text-muted">
                  {i.color ? `${i.color}, ` : ''}
                  <span className="tracking-[0.04em] tabular-nums">{i.sku}</span>
                </p>
              </div>
              <p className="text-sm text-muted tabular-nums">Wanted {i.requestedQty}</p>
              <div className="inline-flex items-center rounded-full border border-line-strong bg-surface focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15" role="group" aria-label={`In stock: ${i.name}`}>
                <button type="button" aria-label="One fewer" disabled={v <= 0} onClick={() => setQty((q) => ({ ...q, [i.id]: Math.max(0, v - 1) }))} className="flex size-11 items-center justify-center rounded-full transition-colors hover:bg-ink/5 disabled:opacity-35">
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
                <button type="button" aria-label="One more" disabled={v >= i.requestedQty} onClick={() => setQty((q) => ({ ...q, [i.id]: Math.min(i.requestedQty, v + 1) }))} className="flex size-11 items-center justify-center rounded-full transition-colors hover:bg-ink/5 disabled:opacity-35">
                  <Plus className="size-4" />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="stock-notes" className="text-[13px] font-semibold text-ink-2">
          Stock notes
        </label>
        <Textarea id="stock-notes" name="stock-notes" autoComplete="off" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="For example: 2 sets arriving Friday…" />
      </div>
      {short > 0 ? (
        <p className="text-sm font-medium text-accent-strong tabular-nums">
          {short} {short === 1 ? 'item is' : 'items are'} short. The PI will use the quantities you confirm here.
        </p>
      ) : null}
      <ErrorLine error={error} op={failedOp} />
      <div className="flex flex-wrap items-center gap-2.5">
        <Button
          disabled={busy !== null || none}
          onClick={() => run('confirm', { op: 'confirm_stock', items: items.map((i) => ({ id: i.id, verified_qty: qty[i.id] ?? 0 })), notes })}
        >
          <Check /> Confirm stock verified
        </Button>
        <Button variant="ghost" disabled={busy !== null} onClick={() => run('reopen', { op: 'reopen' })}>
          <Undo2 /> Back to draft
        </Button>
        <Button disabled aria-describedby="lock-hint" variant="outline" className="sm:ml-auto">
          <Lock /> Lock and generate PI
        </Button>
      </div>
      <p id="lock-hint" className="text-xs text-muted">
        Locking opens once stock is confirmed.
      </p>
    </section>
  );
}

export function StockVerifiedPanel({
  orderId,
  verifiedBy,
  verifiedAt,
  stockNotes,
  lockBlocked = false,
}: {
  orderId: string;
  verifiedBy: string | null;
  verifiedAt: string | null;
  stockNotes: string | null;
  /** A discount above this person's limit has no approval yet (the database refuses the lock too). */
  lockBlocked?: boolean;
}) {
  const { run, busy, error, failedOp } = useOp(orderId);
  return (
    <section className="flex flex-col gap-4 rounded-card border border-ok/25 bg-ok/[0.06] p-5 sm:p-6" aria-labelledby="verified-title">
      <div>
        <h2 id="verified-title" className="flex items-center gap-2 font-display text-[24px] leading-tight font-medium tracking-[-0.01em] text-ok">
          Stock verified
        </h2>
        <p className="mt-1 text-sm text-ink tabular-nums">
          {verifiedBy ? `By ${verifiedBy}` : 'Verified'}
          {verifiedAt ? `, ${new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(verifiedAt))}` : ''}
        </p>
        {stockNotes ? <p className="mt-1.5 text-sm leading-relaxed text-ink-2">{stockNotes}</p> : null}
      </div>
      <p className="text-sm leading-relaxed text-ink-2">Locking assigns the PI number and freezes the items and totals. Changes after this need a new revision.</p>
      <ErrorLine error={error} op={failedOp} />
      <div className="flex flex-wrap gap-2.5">
        <ConfirmButton
          confirmLabel="Tap again to lock the PI"
          busy={busy === 'lock'}
          disabled={lockBlocked}
          aria-describedby={lockBlocked ? 'lock-blocked' : undefined}
          onConfirm={() => run('lock', { op: 'lock' })}
        >
          <Lock /> Lock and generate PI
        </ConfirmButton>
        <Button variant="ghost" disabled={busy !== null} onClick={() => run('reopen', { op: 'reopen' })}>
          <Undo2 /> Back to draft
        </Button>
      </div>
      {lockBlocked ? (
        <p id="lock-blocked" className="text-xs text-muted">
          Locking opens once the discount is approved.
        </p>
      ) : null}
    </section>
  );
}

/* ---------------------------------------------------------------- sent / locked documents */

export function DocActions({ orderId, canRevise, canCancel, kind }: { orderId: string; canRevise: boolean; canCancel: boolean; kind: 'QUOTATION' | 'PI' }) {
  const { run, busy, error, router, failedOp } = useOp(orderId);
  return (
    <div className="flex flex-col gap-2.5 border-t border-line pt-4">
      <div className="flex flex-wrap gap-2.5">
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
      {canRevise ? <p className="text-xs leading-relaxed text-muted">{kind === 'PI' ? 'A revision copies the items into a new draft. This PI stays exactly as issued.' : 'This copies the items into a new draft, so you can change them or take it down the PI path.'}</p> : null}
      <ErrorLine error={error} op={failedOp} />
    </div>
  );
}

/* ---------------------------------------------------------------- delivery tracking */

const fmtDelivered = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

export function DeliveryPanel({
  orderId,
  deliveredAt,
  deliveredBy,
  canMarkDelivered,
  canLogClaims,
}: {
  orderId: string;
  deliveredAt: string | null;
  deliveredBy: string | null;
  canMarkDelivered: boolean;
  canLogClaims: boolean;
}) {
  const { run, busy, error, failedOp } = useOp(orderId);

  if (deliveredAt) {
    return (
      <section className="flex flex-col gap-3 rounded-card border border-ok/30 bg-ok/[0.06] p-5 sm:p-6" aria-labelledby="delivery-title">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="delivery-title" className="flex items-center gap-2 font-display text-[20px] leading-tight font-bold tracking-[-0.02em] text-ok">
              <Truck className="size-5" aria-hidden /> Delivered · {fmtDelivered.format(new Date(deliveredAt))}
            </h2>
            {deliveredBy ? <p className="mt-1 text-sm text-ink-2">Confirmed by {deliveredBy}</p> : null}
          </div>
          {canLogClaims ? (
            <Link href={`/claims/new?orderId=${orderId}`} className={buttonVariants({ size: 'sm' })}>
              <TriangleAlert className="size-4" aria-hidden /> Log a return or damage claim
            </Link>
          ) : null}
        </div>
      </section>
    );
  }

  if (!canMarkDelivered) return null;

  return (
    <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 sm:p-6" aria-labelledby="delivery-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="delivery-title" className="flex items-center gap-2 font-display text-[20px] leading-tight font-bold tracking-[-0.02em] text-ink">
            <Truck className="size-5 text-muted" aria-hidden /> Delivery status
          </h2>
          <p className="mt-1 text-sm text-muted">Mark this PI delivered once goods reach the customer. Return &amp; damage claims open after delivery.</p>
        </div>
        <ConfirmButton variant="outline" confirmLabel="Tap again to mark delivered" busy={busy === 'deliver'} onConfirm={() => run('deliver', { op: 'mark_delivered' })}>
          <Truck className="size-4" aria-hidden /> Mark as Delivered
        </ConfirmButton>
      </div>
      <ErrorLine error={error} op={failedOp} />
    </section>
  );
}
