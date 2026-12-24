'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import Link from '@/components/app-link';
import { loadOrderPreview } from '@/app/(internal)/orders/actions';
import { ReadOnlyLines } from '@/app/(internal)/orders/[id]/order-lines';
import { showFlash } from '@/components/flash';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { OrderSummary } from '@/components/orders/order-summary';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/notice';
import { SkeletonRows } from '@/components/ui/skeleton';
import type { GstType } from '@/lib/money';
import { cn } from '@/lib/utils';
import { runSafeAction } from '@/lib/net-action';
import { patchOrder } from '@/lib/orders-client';
import { B2B_QUOTE_REMINDER, QUOTE_VALIDITY_DAYS, type OrderPreview } from '@/lib/orders-shared';

const DELIVERY: [GstType, string, string][] = [
  ['INTRA_STATE', 'Within Kerala', 'CGST + SGST'],
  ['INTER_STATE', 'Another state', 'IGST'],
];

/**
 * A draft as the customer would receive it: products, totals and notes, then Finalise draft. Read again each time it opens, so
 * it always holds the last saved change. A customer without a GST number has no known state, so where the goods go is asked here,
 * and it decides CGST + SGST or IGST before the figures are fixed. Missing bank details are said, and never stop it.
 * Used by the draft itself and by its card in the list.
 */
export function QuotationPreview({ orderId, open, onClose, title = 'Preview quotation' }: { orderId: string; open: boolean; onClose: () => void; title?: string }) {
  const router = useRouter();
  const [doc, setDoc] = useState<OrderPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  /** The delivery answered in this window. Never filled in beforehand: the draft's own value may only be the default. */
  const [delivery, setDelivery] = useState<GstType | null>(null);
  const [savingDelivery, setSavingDelivery] = useState<GstType | null>(null);

  const load = useCallback(async () => {
    setError(null);
    setDoc(null);
    setDelivery(null);
    const res = await runSafeAction(() => loadOrderPreview(orderId));
    if (!res.ok) return setError(res.error);
    if (res.data) setDoc(res.data);
  }, [orderId]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  async function chooseDelivery(next: GstType) {
    if (!doc || savingDelivery) return;
    setError(null);
    if (doc.gstType !== next) {
      setSavingDelivery(next);
      const r = await patchOrder(orderId, { op: 'set_gst', gst_type: next });
      const res = r.ok ? await runSafeAction(() => loadOrderPreview(orderId)) : null;
      setSavingDelivery(null);
      if (!r.ok) return setError(r.error);
      router.refresh(); // the draft underneath shows the same split
      if (!res?.ok) {
        setDoc(null); // its totals are no longer the saved ones
        return setError(res?.error ?? 'Unable to load the preview. Please try again.');
      }
      if (res.data) setDoc(res.data);
    }
    setDelivery(next);
  }

  async function create() {
    if (doc?.askDelivery && !delivery) return;
    setCreating(true);
    setError(null);
    const r = await patchOrder(orderId, { op: 'quote' });
    setCreating(false);
    if (!r.ok) return setError(r.error);
    showFlash('Quotation created. The PDF is ready to share.');
    onClose();
    router.push(`/orders/${orderId}`);
    router.refresh();
  }

  const mustChoose = Boolean(doc?.askDelivery && doc.canCreate && !delivery);
  const ready = doc && !mustChoose && !savingDelivery && doc.canCreate && doc.items.length > 0 && doc.blocked === 0;
  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title={title}
      note={doc ? [doc.customerName, doc.contact].filter(Boolean).join(', ') : undefined}
      size="lg"
      mobileFullScreen
      busy={creating || savingDelivery !== null}
      focusSelector={null}
      footer={
        <DialogActions>
          <Button type="button" variant="ghost" onClick={onClose} disabled={creating}>
            Close
          </Button>
          <Button type="button" onClick={() => void create()} disabled={!ready || creating}>
            {creating ? <Loader2 className="animate-spin" aria-hidden /> : null} {mustChoose && doc?.items.length && !doc.blocked ? 'Choose delivery first' : 'Finalise draft'}
          </Button>
        </DialogActions>
      }
    >
      <div className="flex flex-col gap-4">
        {error ? (
          <ErrorNotice title={doc ? 'Not saved' : 'Preview not available'} {...(doc ? {} : { onRetry: () => void load() })}>
            {error}
          </ErrorNotice>
        ) : null}
        {doc ? (
          <>
            {doc.items.length ? <ReadOnlyLines items={doc.items} showRequested={false} gstInclusive={doc.totals.gstInclusive} /> : <p className="text-[15px] text-ink-2">Add a product to continue.</p>}
            {doc.blocked ? (
              <p role="alert" className="text-sm text-danger">
                {doc.blocked === 1 ? '1 product is' : `${doc.blocked} products are`} unavailable or out of stock. Change the colour or remove {doc.blocked === 1 ? 'it' : 'them'} in the draft first.
              </p>
            ) : null}
            {doc.askDelivery && doc.canCreate && doc.items.length ? (
              <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 sm:p-6" aria-labelledby="delivery-q">
                <div>
                  <h3 id="delivery-q" className="text-base font-semibold text-ink">
                    Delivery in Kerala or another state?
                  </h3>
                  <p className="mt-0.5 text-[13px] text-muted">This customer has no GST number, so please choose. It sets the GST type.</p>
                </div>
                <div role="group" aria-labelledby="delivery-q" className="grid grid-cols-2 gap-2">
                  {DELIVERY.map(([value, label, tax]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={delivery === value}
                      disabled={creating || savingDelivery !== null}
                      onClick={() => void chooseDelivery(value)}
                      className={cn('min-h-14 rounded-card border p-3 text-left text-ink transition-colors', delivery === value ? 'border-primary/45 bg-primary/[0.1]' : 'border-line-strong bg-surface hover:bg-tint/40')}
                    >
                      <span className="flex items-center gap-2 text-[15px] font-semibold">
                        {label} {savingDelivery === value ? <Loader2 className="size-4 animate-spin" aria-label="Saving" /> : null}
                      </span>
                      <span className="mt-0.5 block text-[13px] text-ink-2">{tax}</span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}
            <OrderSummary order={doc} />
            {doc.bankMissing && doc.canCreate ? (
              <p role="status" className="rounded-panel border border-accent/30 bg-accent/[0.08] p-3.5 text-sm leading-relaxed text-accent-strong">
                The quotation will not show bank or UPI details, because none are saved.{' '}
                {doc.bankMissing === 'owner' ? (
                  <Link href="/account#company" className="font-semibold underline underline-offset-4">
                    Add them in Settings
                  </Link>
                ) : (
                  'Ask the owner to add them in Settings.'
                )}
              </p>
            ) : null}
            {doc.notes ? (
              <section className="rounded-card border border-line bg-surface p-4 sm:p-6">
                <h3 className="text-base font-semibold">Notes</h3>
                <p className="mt-1.5 text-[15px] leading-relaxed whitespace-pre-line break-words text-ink-2">{doc.notes}</p>
              </section>
            ) : null}
            <p className="text-sm leading-relaxed text-muted">
              Valid for {QUOTE_VALIDITY_DAYS} days from the date of issue, subject to stock availability.
              {doc.isB2B ? ` ${B2B_QUOTE_REMINDER}` : ''}
            </p>
          </>
        ) : error ? null : (
          <SkeletonRows label="Loading the preview" count={4} />
        )}
      </div>
    </FloatingDialog>
  );
}
