'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { FormProvider, useForm } from 'react-hook-form';
import { PencilLine } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { focusFirstInvalid } from '@/lib/form-focus';
import { changedFields, type ProposedChanges } from '@/lib/product-changes';
import type { ProductSubmission } from '@/lib/products';
import { GST_RATES, productChangesSchema, specsFromJson } from '@/lib/validation/product';
import { loadProductForRequest, requestProductUpdate } from './actions';
import { CoreFields, DetailFields, EntryPanel, EntrySection, TagsField, type Details } from './details-fields';
import { PriceWarning } from './price-warning';

type Values = Details & { tags: string[]; mrp_price: number; dp_price: number; gst_rate: number; deltas: Record<string, number>; note: string };

export type OwnRequest = { proposed: ProposedChanges; note: string | null };

const noWheel = (e: React.WheelEvent<HTMLInputElement>) => e.currentTarget.blur();

/**
 * "Request price / detail update" on a live product (039). The live product is fetched only when the form is opened; what is
 * sent is only what changed, and nothing changes until a Manager or the owner approves it. A person without manage_products
 * gets no current prices (042): those boxes start blank, and blank asks for no change.
 */
export function UpdateRequest({ productId, categorySuggestions, pending }: { productId: string; categorySuggestions: string[]; pending: OwnRequest | null }) {
  // The dialog keeps the product it was opened with while it fades out; `opened` counts openings so each one starts a fresh form.
  const [product, setProduct] = useState<ProductSubmission | null>(null);
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoad] = useTransition();

  return (
    <div className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4">
      {product ? (
        <RequestForm key={opened} open={open} product={product} categorySuggestions={categorySuggestions} pending={pending} onClose={() => setOpen(false)} />
      ) : null}
      <p className="text-sm text-ink-2">
        {pending
          ? 'Your change request is waiting for a Manager. Open it to change what you asked for.'
          : 'Prices, name and details of a live product change after a Manager approves them.'}
      </p>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button
        variant="outline"
        className="self-start max-sm:w-full"
        disabled={loading}
        onClick={() => {
          setError(null);
          startLoad(async () => {
            try {
              const res = await loadProductForRequest(productId);
              if (!res.ok) return setError(res.error);
              setProduct(res.data.product);
              setOpened((n) => n + 1);
              setOpen(true);
            } catch {
              setError('That did not load. Check the connection and try again.');
            }
          });
        }}
      >
        <PencilLine aria-hidden /> {loading ? 'Opening…' : 'Request price / detail update'}
      </Button>
    </div>
  );
}

/** Current values with anything already asked for laid over them, so sending again keeps the earlier request. */
function startValues(p: ProductSubmission, pending: OwnRequest | null): Values {
  const next = { ...p, ...pending?.proposed };
  const asked = new Map(pending?.proposed.variant_deltas?.map((d) => [d.variant_id, d.price_delta]));
  const amount = (n: number | string | null) => (n === null ? Number.NaN : Number(n)); // hidden: an empty box, never 0
  // A media-only sender sees no live GST rate either: the select starts on "No change" unless they asked for one before.
  const hidden = p.mrp_price === null;
  const gst = pending?.proposed.gst_rate !== undefined ? Number(pending.proposed.gst_rate) : hidden ? Number.NaN : amount(p.gst_rate);
  return {
    name: next.name,
    brand: next.brand,
    categories: next.categories,
    description: next.description ?? '',
    specs: specsFromJson(next.specs),
    tags: next.tags,
    mrp_price: amount(next.mrp_price),
    dp_price: amount(next.dp_price),
    gst_rate: gst,
    deltas: Object.fromEntries(p.variants.map((v) => [v.id, asked.get(v.id) ?? amount(v.price_delta)])),
    note: pending?.note ?? '',
  };
}

function RequestForm({
  open,
  product,
  categorySuggestions,
  pending,
  onClose,
}: {
  open: boolean;
  product: ProductSubmission;
  categorySuggestions: string[];
  pending: OwnRequest | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const [sending, startSend] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [formEl, setFormEl] = useState<HTMLFormElement | null>(null);
  const formId = useId();
  const form = useForm<Values>({ defaultValues: startValues(product, pending) });
  const { register, getValues, setError: setFieldError, clearErrors, formState } = form;
  const colours = product.variants.filter((v) => v.is_active);
  const hidden = product.mrp_price === null;
  const gstOptions = [...new Set([...GST_RATES, ...(hidden || product.gst_rate === null ? [] : [Number(product.gst_rate)])])].sort((a, b) => a - b);

  function send() {
    setError(null);
    clearErrors();
    const values = getValues();
    const changes = changedFields(hidden ? { ...product, gst_rate: null } : product, values);
    if (!Object.keys(changes).length) return setError('Nothing has changed yet.');
    if (hidden && (changes.mrp_price === undefined) !== (changes.dp_price === undefined)) {
      setFieldError(changes.mrp_price === undefined ? 'mrp_price' : 'dp_price', { message: 'Enter this too' });
      focusFirstInvalid(formEl);
      return setError('Enter both MRP and DP to change a price.');
    }
    const checked = productChangesSchema.safeParse(changes);
    if (!checked.success) {
      for (const issue of checked.error.issues) setFieldError(issue.path.join('.') as keyof Values, { message: issue.message });
      focusFirstInvalid(formEl);
      return setError(checked.error.issues[0]?.message ?? 'Check the highlighted fields.');
    }
    const mrp = values.mrp_price;
    const dp = values.dp_price;
    if (dp > mrp) return setError('DP cannot be above MRP.');
    startSend(async () => {
      try {
        const res = await requestProductUpdate({ product_id: product.id, changes, note: values.note });
        if (!res.ok) return setError(res.error);
        showFlash('Sent for Manager approval. The live product changes once approved.');
        refreshPendingCounts();
        onClose();
        router.refresh();
      } catch {
        setError('That did not send. Check the connection and try again.');
      }
    });
  }

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title="Request price / detail update"
      note="Nothing changes on the live product until a Manager or the owner approves it."
      size="lg"
      busy={sending}
      focusSelector={null}
      footer={
        <div className="flex flex-col gap-2">
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <DialogActions>
            <Button variant="ghost" onClick={onClose} disabled={sending}>
              Cancel
            </Button>
            <Button type="submit" form={formId} disabled={sending}>
              {sending ? 'Sending…' : 'Send for Manager Approval'}
            </Button>
          </DialogActions>
        </div>
      }
    >
      <FormProvider {...form}>
        <form
          id={formId}
          ref={setFormEl}
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
          className="fast-entry flex flex-col gap-4"
          noValidate
        >
          <EntryPanel>
            <EntrySection title="New prices">
              {hidden ? (
                <p className="text-[13px] text-muted">
                  Current prices are hidden. Leave a box blank to keep its price. To change a price, enter both MRP and DP.
                </p>
              ) : null}
              <div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-3">
                <Field label="MRP ₹ (incl. GST)" htmlFor="req-mrp" error={formState.errors.mrp_price?.message}>
                  <Input
                    id="req-mrp"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    onWheel={noWheel}
                    className="px-3 tabular-nums"
                    aria-invalid={!!formState.errors.mrp_price}
                    {...register('mrp_price', { valueAsNumber: true })}
                  />
                </Field>
                <Field label="DP ₹ (+ GST)" htmlFor="req-dp" error={formState.errors.dp_price?.message}>
                  <Input
                    id="req-dp"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    onWheel={noWheel}
                    className="px-3 tabular-nums"
                    aria-invalid={!!formState.errors.dp_price}
                    {...register('dp_price', { valueAsNumber: true })}
                  />
                </Field>
                <Field label="GST %" htmlFor="req-gst">
                  <Select id="req-gst" className="px-3 tabular-nums" {...register('gst_rate', { valueAsNumber: true })}>
                    {hidden ? <option value="">No change</option> : null}
                    {gstOptions.map((r) => (
                      <option key={r} value={r}>
                        {r}%
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <PriceWarning />
              {colours.length ? (
                <fieldset className="flex flex-col gap-2">
                  <legend className="text-[13px] font-semibold text-ink-2">Price delta per colour (₹, added to DP and MRP)</legend>
                  {colours.map((v) => (
                    <label key={v.id} className="mt-2 flex items-center justify-between gap-3 text-sm">
                      <span className="min-w-0 truncate">{v.color_name}</span>
                      <Input
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        onWheel={noWheel}
                        placeholder={hidden ? 'No change' : undefined}
                        className="w-32 shrink-0 px-3 tabular-nums"
                        {...register(`deltas.${v.id}`, { valueAsNumber: true })}
                      />
                    </label>
                  ))}
                </fieldset>
              ) : null}
            </EntrySection>

            <EntrySection title="Product">
              <CoreFields categorySuggestions={categorySuggestions} sku={false} />
            </EntrySection>

            <EntrySection title="Details and search tags">
              <DetailFields />
              <TagsField />
              <Field label="Note for the Manager" htmlFor="req-note" hint="Optional, e.g. why the price changed.">
                <Textarea id="req-note" rows={2} maxLength={500} {...register('note')} />
              </Field>
            </EntrySection>
          </EntryPanel>
        </form>
      </FormProvider>
    </FloatingDialog>
  );
}
