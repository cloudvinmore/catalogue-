'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { loadOrderPreview } from '@/app/(internal)/orders/actions';
import { ReadOnlyLines } from '@/app/(internal)/orders/[id]/order-lines';
import { showFlash } from '@/components/flash';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { OrderSummary } from '@/components/orders/order-summary';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/notice';
import { SkeletonRows } from '@/components/ui/skeleton';
import { runSafeAction } from '@/lib/net-action';
import { patchOrder } from '@/lib/orders-client';
import { B2B_QUOTE_REMINDER, QUOTE_VALIDITY_DAYS, type OrderPreview } from '@/lib/orders-shared';

/**
 * A draft as the customer would receive it: products, totals and notes, then Create quotation. Read again each time it opens, so
 * it always holds the last saved change. Used by the draft itself and by its card in the list.
 */
export function QuotationPreview({ orderId, open, onClose, title = 'Preview quotation' }: { orderId: string; open: boolean; onClose: () => void; title?: string }) {
  const router = useRouter();
  const [doc, setDoc] = useState<OrderPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    setDoc(null);
    const res = await runSafeAction(() => loadOrderPreview(orderId));
    if (!res.ok) return setError(res.error);
    if (res.data) setDoc(res.data);
  }, [orderId]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  async function create() {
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

  const ready = doc && doc.canCreate && doc.items.length > 0 && doc.blocked === 0;
  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title={title}
      note={doc ? [doc.customerName, doc.contact].filter(Boolean).join(', ') : undefined}
      size="lg"
      mobileFullScreen
      busy={creating}
      focusSelector={null}
      footer={
        <DialogActions>
          <Button type="button" variant="ghost" onClick={onClose} disabled={creating}>
            Close
          </Button>
          <Button type="button" onClick={() => void create()} disabled={!ready || creating}>
            {creating ? <Loader2 className="animate-spin" aria-hidden /> : null} Create quotation
          </Button>
        </DialogActions>
      }
    >
      <div className="flex flex-col gap-4">
        {error ? (
          <ErrorNotice title={doc ? 'Quotation was not created' : 'Preview not available'} {...(doc ? {} : { onRetry: () => void load() })}>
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
            <OrderSummary order={doc} />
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
