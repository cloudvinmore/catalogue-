'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FilePlus2, Undo2 } from 'lucide-react';
import { ConfirmButton } from '@/components/confirm-button';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/form';
import { patchOrder } from '@/lib/orders-client';
import { showFlash } from '@/components/flash';
import { ErrorNotice } from '@/components/ui/notice';
import { B2B_QUOTE_REMINDER } from '@/lib/orders-shared';
import type { GstType } from '@/lib/money';
import { OFFLINE_ERROR } from '@/lib/net-action';
import { setPendingSave, useHasPendingSaves } from '@/lib/pending-saves';
import { cn } from '@/lib/utils';

/** What each finished step confirms, with the next thing to do. The page re-renders with the new status underneath. */
const DONE: Record<string, string> = {
  quote: 'Quotation issued. Download or share the PDF next.',
  cancel: 'Cancelled. It stays in the list for the record.',
  reopen: 'Back to draft. Change the items, then create the quotation.',
};

/** What a failed step was, in words, for the error heading. */
const FAILED: Record<string, string> = {
  quote: 'Quotation was not issued',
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
    if (!r.ok) return setError(r.error === OFFLINE_ERROR ? 'The connection dropped before the server answered. Reconnect, then check the status above before trying again.' : r.error);
    if (DONE[name]) showFlash(DONE[name]);
    if (after) after(r.data);
    else router.refresh();
  }
  const [failedOp, setFailedOp] = useState<string | null>(null);
  return { run, busy, error, router, failedOp };
}

/** The server's reason (status rules) plus the step name; no automatic retry, because these steps change the document. */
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
        {gstin
          ? `Chosen from the GSTIN (${gstin.slice(0, 2)}). Change it if the goods ship to another state.`
          : gstType === 'INTER_STATE'
            ? 'No GSTIN on file, switched to IGST by hand.'
            : 'No GSTIN on file, so Kerala is assumed.'}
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
  // A changed note holds Create quotation until it is saved (it saves on blur, which a tap on the button causes first).
  const dirty = value.trim() !== (notes ?? '').trim();
  useEffect(() => {
    setPendingSave('notes', dirty);
    return () => setPendingSave('notes', false);
  }, [dirty]);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="order-notes" className="text-[13px] font-semibold text-ink-2">
        Notes on the document
      </label>
      <Textarea
        id="order-notes"
        name="order-notes"
        autoComplete="off"
        rows={3}
        maxLength={1000}
        value={value}
        placeholder="Delivery floor, packing, anything agreed with the customer…"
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

/* ---------------------------------------------------------------- draft */

export function DraftActions({ orderId, hasItems, isB2B, blockedLines = 0, outOfStockLines = 0 }: { orderId: string; hasItems: boolean; isB2B: boolean; blockedLines?: number; outOfStockLines?: number }) {
  const { run, busy, error, failedOp } = useOp(orderId);
  const [remind, setRemind] = useState(false);
  const saving = useHasPendingSaves();
  const held = saving || blockedLines > 0 || outOfStockLines > 0;
  return (
    <div className="flex flex-col gap-3.5">
      <section className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 sm:p-6" aria-labelledby="quote-title">
        <div>
          <h2 id="quote-title" className="font-display text-[22px] leading-tight font-medium tracking-[-0.01em]">Quotation</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted">A price sheet for the customer.</p>
        </div>
        {remind ? (
          <div className="flex flex-col gap-3">
            <p role="status" className="rounded-panel border border-line bg-tint/50 p-3.5 text-sm leading-relaxed text-ink-2">
              {B2B_QUOTE_REMINDER}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => run('quote', { op: 'quote' })} disabled={busy !== null || held}>
                <FilePlus2 /> Create quotation
              </Button>
              <Button variant="ghost" onClick={() => setRemind(false)}>
                Not now
              </Button>
            </div>
          </div>
        ) : (
          <Button className="self-start" disabled={!hasItems || busy !== null || held} onClick={() => (isB2B ? setRemind(true) : run('quote', { op: 'quote' }))}>
            <FilePlus2 /> Create quotation
          </Button>
        )}
        {blockedLines > 0 ? (
          <p className="text-sm text-danger">Remove the unavailable {blockedLines === 1 ? 'item' : 'items'} above first.</p>
        ) : outOfStockLines > 0 ? (
          <p className="text-sm text-danger">Remove the out-of-stock {outOfStockLines === 1 ? 'item' : 'items'} above first.</p>
        ) : saving ? (
          <p className="text-sm text-muted" role="status">
            Saving your changes…
          </p>
        ) : null}
      </section>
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

/* ---------------------------------------------------------------- left in the retired stock check */

export function OldStockCheck({ orderId }: { orderId: string }) {
  const { run, busy, error, failedOp } = useOp(orderId);
  return (
    <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 sm:p-6">
      <p className="text-sm leading-relaxed text-ink-2">This quotation was waiting for a stock check, which the app no longer does. Take it back to draft to finish it as a quotation, or cancel it.</p>
      <ErrorLine error={error} op={failedOp} />
      <div className="flex flex-wrap gap-2.5">
        <Button disabled={busy !== null} onClick={() => run('reopen', { op: 'reopen' })}>
          <Undo2 /> Back to draft
        </Button>
        <ConfirmButton variant="ghost" confirmLabel="Tap again to cancel this quotation" busy={busy === 'cancel'} onConfirm={() => run('cancel', { op: 'cancel' })}>
          Cancel order
        </ConfirmButton>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- sent quotation */

export function DocActions({ orderId, canRevise, canCancel }: { orderId: string; canRevise: boolean; canCancel: boolean }) {
  const { run, busy, error, router, failedOp } = useOp(orderId);
  return (
    <div className="flex flex-col gap-2.5 border-t border-line pt-4">
      <div className="flex flex-wrap gap-2.5">
        {canRevise ? (
          <Button
            variant="outline"
            disabled={busy !== null}
            onClick={() =>
              run('revise', { op: 'revise' }, (d) => {
                if (typeof d.message === 'string') showFlash(d.message);
                router.push(`/orders/${d.id as string}`);
              })
            }
          >
            <FilePlus2 /> Revise
          </Button>
        ) : null}
        {canCancel ? (
          <ConfirmButton variant="ghost" confirmLabel="Tap again to cancel this quotation" busy={busy === 'cancel'} onConfirm={() => run('cancel', { op: 'cancel' })}>
            Cancel quotation
          </ConfirmButton>
        ) : null}
      </div>
      {canRevise ? <p className="text-xs leading-relaxed text-muted">A revision copies the items into a new draft.</p> : null}
      <ErrorLine error={error} op={failedOp} />
    </div>
  );
}
