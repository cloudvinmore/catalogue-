'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ConfirmButton } from '@/components/confirm-button';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { GST_RATES, productPricingSchema, sendBackSchema } from '@/lib/validation/product';
import { marginWarning } from '../../../admin/products/price-warning';
import { deleteProduct, priceAndPublishProduct, sendBackProduct } from '../../../admin/products/actions';

const OFFLINE = 'That did not save. Check the connection and try again.';

/** A manager sets MRP, DP and GST and publishes, or sends the draft back to Graphics with a note. */
export function PricingReview({ productId, gstRate, hasPhoto }: { productId: string; gstRate: number; hasPhoto: boolean }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [mrp, setMrp] = useState('');
  const [dp, setDp] = useState('');
  const [gst, setGst] = useState(String(gstRate));
  const [returning, setReturning] = useState(false);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{ mrp_price?: string; dp_price?: string; note?: string; form?: string }>({});

  function publish(e: React.FormEvent) {
    e.preventDefault();
    const parsed = productPricingSchema.safeParse({ id: productId, mrp_price: Number(mrp), dp_price: Number(dp), gst_rate: Number(gst) });
    if (!parsed.success) {
      const next: typeof errors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] === 'mrp_price' || issue.path[0] === 'dp_price' ? issue.path[0] : 'form';
        next[key] ??= issue.message;
      }
      return setErrors(next);
    }
    setErrors({});
    start(async () => {
      try {
        const res = await priceAndPublishProduct(parsed.data);
        if (!res.ok) return setErrors({ form: res.error });
        showFlash(res.data.status === 'PUBLISHED' ? 'Published to the catalogue' : 'Price saved. Sent to Graphics for photos.');
        refreshPendingCounts();
        router.push('/pending');
      } catch {
        setErrors({ form: OFFLINE });
      }
    });
  }

  function sendBack() {
    const parsed = sendBackSchema.safeParse({ id: productId, note });
    if (!parsed.success) return setErrors({ note: parsed.error.issues[0]?.message });
    setErrors({});
    start(async () => {
      try {
        const res = await sendBackProduct(parsed.data);
        if (!res.ok) return setErrors({ form: res.error });
        showFlash('Sent back to Graphics');
        refreshPendingCounts();
        router.push('/pending');
      } catch {
        setErrors({ form: OFFLINE });
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Price</CardTitle>
        <p className="text-sm text-muted">MRP includes GST; the dealer price has GST added on top. Colour price differences can be set later in the product editor.</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form onSubmit={publish} className="flex flex-col gap-4" noValidate>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="MRP ₹ (incl. GST)" htmlFor="mrp_price" error={errors.mrp_price}>
              <Input id="mrp_price" type="number" inputMode="decimal" min="1" step="0.01" autoComplete="off" value={mrp} onChange={(e) => setMrp(e.target.value)} />
            </Field>
            <Field label="Dealer price ₹ (+ GST)" htmlFor="dp_price" error={errors.dp_price}>
              <Input id="dp_price" type="number" inputMode="decimal" min="1" step="0.01" autoComplete="off" value={dp} onChange={(e) => setDp(e.target.value)} />
            </Field>
            <Field label="GST rate" htmlFor="gst_rate">
              <Select id="gst_rate" value={gst} onChange={(e) => setGst(e.target.value)}>
                {GST_RATES.map((r) => (
                  <option key={r} value={r}>
                    {r}%
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <p role="status" className="text-[13px] text-danger empty:hidden">
            {marginWarning(mrp === '' ? undefined : Number(mrp), dp === '' ? undefined : Number(dp), Number(gst))}
          </p>
          {!hasPhoto ? <Alert>There is no photo yet. Saving the price sends this to Graphics, and it goes live when they add one.</Alert> : null}
          {errors.form && !returning ? <Alert tone="error">{errors.form}</Alert> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="lg" disabled={busy}>
              {hasPhoto ? 'Verify & Publish' : 'Save price and send for photos'}
            </Button>
            <Button variant="outline" size="lg" onClick={() => setReturning(true)} disabled={busy}>
              Send Back
            </Button>
          </div>
        </form>

        <FloatingDialog
          open={returning}
          onClose={() => {
            setReturning(false);
            setErrors((e) => ({ ...e, note: undefined, form: undefined }));
          }}
          title="Send back to Graphics"
          note="Graphics sees your note and can resubmit."
          size="sm"
          busy={busy}
          footer={
            <div className="flex flex-col gap-2">
              {errors.form ? <p role="alert" className="text-sm text-danger">{errors.form}</p> : null}
              <DialogActions>
                <Button variant="ghost" onClick={() => setReturning(false)} disabled={busy}>
                  Cancel
                </Button>
                <Button onClick={sendBack} disabled={busy}>
                  {busy ? 'Sending…' : 'Send back to Graphics'}
                </Button>
              </DialogActions>
            </div>
          }
        >
          <Field label="What needs changing?" htmlFor="note" error={errors.note} hint="Graphics sees this note.">
            <Textarea id="note" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </FloatingDialog>

        <div className="border-t border-line pt-3">
          <DeleteDraft productId={productId} />
        </div>
      </CardContent>
    </Card>
  );
}

/** For a draft made by mistake: removes it with its colours and photos (manage_products only, like any product delete). */
export function DeleteDraft({ productId }: { productId: string }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex flex-col items-start gap-2">
      <ConfirmButton
        variant="ghost"
        size="sm"
        className="text-danger"
        busy={busy}
        confirmLabel="Tap again to delete for good"
        onConfirm={() =>
          start(async () => {
            try {
              const res = await deleteProduct(productId);
              if (!res.ok) return setError(res.error);
              showFlash('Draft deleted');
              refreshPendingCounts();
              router.push('/pending');
            } catch {
              setError(OFFLINE);
            }
          })
        }
      >
        Delete this draft
      </ConfirmButton>
      {error ? <Alert tone="error">{error}</Alert> : null}
    </div>
  );
}
