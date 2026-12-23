'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, FilePlus2, Undo2 } from 'lucide-react';
import { ConfirmButton } from '@/components/confirm-button';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/form';
import { patchOrder } from '@/lib/orders-client';
import { showFlash } from '@/components/flash';
import { ErrorNotice } from '@/components/ui/notice';
import { QuotationPreview } from '@/components/orders/quotation-preview';
import type { GstType } from '@/lib/money';
import { OFFLINE_ERROR } from '@/lib/net-action';
import { setPendingSave, useHasPendingSaves } from '@/lib/pending-saves';
import { cn } from '@/lib/utils';

/** What each finished step confirms, with the next thing to do. The page re-renders with the new status underneath. */
const DONE: Record<string, string> = {
  cancel: 'Quotation cancelled.',
  reopen: 'Back to draft. Change the items, then create the quotation.',
};

/** What a failed step was, in words, for the error heading. */
const FAILED: Record<string, string> = {
  cancel: 'Not cancelled',
  revise: 'Revision was not created',
  reopen: 'Not reopened',
  gst: 'GST type was not changed',
  notes: 'Unable to save the notes',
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
    if (!r.ok) return setError(r.error === OFFLINE_ERROR ? 'Connection interrupted. Check the status above before trying again.' : r.error);
    if (DONE[name]) showFlash(DONE[name]);
    if (after) after(r.data);
    else router.refresh();
  }
  const [failedOp, setFailedOp] = useState<string | null>(null);
  return { run, busy, error, router, failedOp };
}

/** The server's reason (status rules) plus the step name; no automatic retry, because these steps change the document. */
const ErrorLine = ({ error, op }: { error: string | null; op?: string | null }) =>
  error ? <ErrorNotice title={(op && FAILED[op]) || 'Action not completed'}>{error}</ErrorNotice> : null;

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
      <p className="text-[15px] text-ink-2">
        Delivery {o[0] === 'INTRA_STATE' ? 'within Kerala' : 'to another state'} · {o[2]}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2.5">
      <h2 id="gst-label" className="text-lg leading-tight font-semibold text-ink">
        Delivery state
      </h2>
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
            <span className="block text-[15px] font-semibold">{label}</span>
            <span className={cn('mt-0.5 block text-[13px]', gstType === k ? 'text-on-primary/80' : 'text-muted')}>{sub}</span>
          </button>
        ))}
      </div>
      <p className="text-[13px] leading-relaxed text-muted tabular-nums">
        {gstin
          ? `Based on the GSTIN (${gstin.slice(0, 2)}). Change if delivery is to another state.`
          : gstType === 'INTER_STATE'
            ? 'No GSTIN recorded. IGST selected manually.'
            : 'No GSTIN recorded. Kerala applied by default.'}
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
    <details open={notes ? true : undefined} className="group">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-field text-lg font-semibold text-ink [&::-webkit-details-marker]:hidden">
        Notes
        <ChevronDown className="size-5 shrink-0 text-muted transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
      </summary>
      <div className="flex flex-col gap-1.5 pt-1">
      <label htmlFor="order-notes" className="text-[13px] text-muted">
        Printed on the quotation
      </label>
      <Textarea
        id="order-notes"
        name="order-notes"
        autoComplete="off"
        rows={3}
        className="text-base"
        maxLength={1000}
        value={value}
        placeholder="Delivery floor, packing or agreed terms"
        onChange={(e) => {
          setValue(e.target.value);
          setSaved(false);
        }}
        onBlur={() => {
          if (value.trim() !== (notes ?? '').trim()) run('notes', { op: 'set_notes', notes: value.trim() }, () => setSaved(true));
        }}
      />
      <p className="min-h-5 text-[13px] text-muted" role="status" aria-live="polite">
        {busy ? 'Saving…' : saved ? 'Saved' : ''}
      </p>
      <ErrorLine error={error} op={failedOp} />
      </div>
    </details>
  );
}

/* ---------------------------------------------------------------- draft */

/** A draft's way out: asks first, then it moves to Cancelled documents. */
export function CancelDraft({ orderId }: { orderId: string }) {
  const { run, busy, error, failedOp } = useOp(orderId);
  return (
    <div className="flex flex-col gap-2.5">
      <ConfirmButton variant="ghost" className="self-start" confirmLabel="Confirm cancellation" busy={busy === 'cancel'} onConfirm={() => run('cancel', { op: 'cancel' })}>
        Cancel draft
      </ConfirmButton>
      <ErrorLine error={error} op={failedOp} />
    </div>
  );
}

/**
 * Pinned above the dock while a draft is open: the total and Preview quotation, which holds Create quotation. It waits for edits
 * that are still being saved, and for lines that must be removed first.
 */
export function DraftBar({ orderId, total, hasItems, blockedLines = 0, outOfStockLines = 0 }: { orderId: string; total: string; hasItems: boolean; blockedLines?: number; outOfStockLines?: number }) {
  const [open, setOpen] = useState(false);
  const saving = useHasPendingSaves();
  const reason = blockedLines
    ? `Remove unavailable ${blockedLines === 1 ? 'product' : 'products'} to continue.`
    : outOfStockLines
      ? `Remove out-of-stock ${outOfStockLines === 1 ? 'product' : 'products'} to continue.`
      : !hasItems
        ? 'Add a product to continue.'
        : null;
  return (
    <div className="sticky bottom-[calc(5.75rem+env(safe-area-inset-bottom))] z-30 rounded-panel border border-line bg-surface p-3 shadow-float lg:bottom-28">
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 pl-1">
          <span className="block text-[13px] text-muted">Grand total</span>
          <span className="block truncate text-lg leading-tight font-bold text-ink tabular-nums">{total}</span>
        </p>
        <Button size="lg" className="shrink-0 px-5" disabled={saving || reason !== null} onClick={() => setOpen(true)} aria-haspopup="dialog">
          {saving ? 'Saving…' : 'Preview quotation'}
        </Button>
      </div>
      {reason ? <p className={cn('mt-2 pl-1 text-[13px]', blockedLines || outOfStockLines ? 'text-danger' : 'text-muted')}>{reason}</p> : null}
      <QuotationPreview orderId={orderId} open={open} onClose={() => setOpen(false)} />
    </div>
  );
}

/* ---------------------------------------------------------------- left in the retired stock check */

export function OldStockCheck({ orderId }: { orderId: string }) {
  const { run, busy, error, failedOp } = useOp(orderId);
  return (
    <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 sm:p-6">
      <p className="text-sm leading-relaxed text-ink-2">This quotation is archived at stock review. Return it to draft or cancel it.</p>
      <ErrorLine error={error} op={failedOp} />
      <div className="flex flex-wrap gap-2.5">
        <Button disabled={busy !== null} onClick={() => run('reopen', { op: 'reopen' })}>
          <Undo2 /> Back to draft
        </Button>
        <ConfirmButton variant="ghost" confirmLabel="Confirm cancellation" busy={busy === 'cancel'} onConfirm={() => run('cancel', { op: 'cancel' })}>
          Cancel quotation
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
      <div className="grid gap-2 sm:flex sm:flex-wrap sm:gap-2.5">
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
          <ConfirmButton variant="ghost" confirmLabel="Confirm cancellation" busy={busy === 'cancel'} onConfirm={() => run('cancel', { op: 'cancel' })}>
            Cancel quotation
          </ConfirmButton>
        ) : null}
      </div>
      {canRevise ? <p className="text-[13px] leading-relaxed text-muted">A revision copies the items into a new draft.</p> : null}
      <ErrorLine error={error} op={failedOp} />
    </div>
  );
}
