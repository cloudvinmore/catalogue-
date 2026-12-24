'use client';

import { useId, useRef, useState, useTransition } from 'react';
import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { Pencil } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/form';
import { focusFirstInvalid, issuesByField } from '@/lib/form-focus';
import { editCustomerSchema } from '@/lib/validation/customer';
import { updateCustomerDetails } from '../actions';

export type EditableCustomer = {
  full_name: string;
  mobile_number: string;
  whatsapp_number: string;
  business_name: string;
  gstin: string;
  billing_address: string;
  shipping_address: string;
  assigned_salesman_id: string;
};

/** The form's own copy of the saved details: an empty WhatsApp means "same as mobile". */
const formOf = (c: EditableCustomer) => ({
  ...c,
  whatsapp_number: c.whatsapp_number === c.mobile_number ? '' : c.whatsapp_number,
  shipping_same: !c.shipping_address || c.shipping_address === c.billing_address,
});

/**
 * "Edit details": corrects who the customer is and how to reach them. The customer type is not here on purpose, because
 * it decides which prices they may be shown.
 */
export function EditCustomer({
  customerId,
  initial,
  takesGstin,
  typeStays = false,
  executives,
  openOnLoad = false,
}: {
  customerId: string;
  initial: EditableCustomer;
  takesGstin: boolean;
  /** A dealer saved without GST: say that adding a number does not change their type. */
  typeStays?: boolean;
  executives: { id: string; full_name: string }[];
  /** Arrived from an "add the GST number" link (`?edit=1`). */
  openOnLoad?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(openOnLoad);
  const [form, setForm] = useState(() => formOf(initial));
  const [error, setError] = useState<{ text: string; existingId?: string } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();
  const ref = useRef<HTMLFormElement>(null);
  const formId = useId();

  const set = (key: keyof typeof form, value: string | boolean) => {
    setForm((f) => ({ ...f, [key]: value }));
    setFieldErrors((f) => (f[key] ? { ...f, [key]: '' } : f));
  };

  function show() {
    setForm(formOf(initial));
    setError(null);
    setFieldErrors({});
    setOpen(true);
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = editCustomerSchema.safeParse(form);
    if (!parsed.success) {
      setFieldErrors(issuesByField(parsed.error.issues));
      focusFirstInvalid(ref.current);
      return;
    }
    setFieldErrors({});
    start(async () => {
      const res = await updateCustomerDetails(customerId, parsed.data).catch(() => ({
        ok: false as const,
        error: 'Unable to save changes. Check your connection and try again.',
        existingId: undefined,
      }));
      if (!res.ok) return setError({ text: res.error, existingId: res.existingId });
      setOpen(false);
      showFlash('Customer details saved.');
      router.refresh();
    });
  }

  const input = (key: 'full_name' | 'mobile_number' | 'whatsapp_number' | 'business_name' | 'gstin') => ({
    value: form[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(key, key === 'gstin' ? e.target.value.toUpperCase().replace(/ /g, '') : e.target.value),
    autoComplete: 'off',
  });

  return (
    <>
      <Button type="button" variant="outline" onClick={show}>
        <Pencil className="size-4" aria-hidden /> Edit details
      </Button>
      <FloatingDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Edit details"
        size="md"
        busy={saving}
        focusSelector={null}
        footer={
          <div className="flex flex-col gap-2">
            {error ? (
              <Alert tone="error">
                {error.text}{' '}
                {error.existingId ? (
                  <Link href={`/customers/${error.existingId}`} className="font-semibold underline underline-offset-4">
                    Open their profile
                  </Link>
                ) : null}
              </Alert>
            ) : null}
            <DialogActions>
              <Button variant="ghost" onClick={() => setOpen(false)} disabled={saving}>
                Cancel
              </Button>
              <Button type="submit" form={formId} disabled={saving}>
                {saving ? 'Saving…' : 'Save details'}
              </Button>
            </DialogActions>
          </div>
        }
      >
        <form id={formId} ref={ref} onSubmit={save} noValidate className="flex flex-col gap-4 [&_textarea]:resize-none">
          <Field label="Contact name" error={fieldErrors.full_name || undefined}>
            <Input {...input('full_name')} maxLength={100} />
          </Field>
          <Field label="Mobile number" error={fieldErrors.mobile_number || undefined}>
            <Input {...input('mobile_number')} inputMode="tel" maxLength={20} className="tabular-nums" />
          </Field>
          <Field label="WhatsApp number" hint="Leave empty if it is the same as the mobile" error={fieldErrors.whatsapp_number || undefined}>
            <Input {...input('whatsapp_number')} inputMode="tel" maxLength={20} className="tabular-nums" />
          </Field>
          <Field label="Business or firm name" error={fieldErrors.business_name || undefined}>
            <Input {...input('business_name')} maxLength={150} />
          </Field>
          {takesGstin ? (
            <Field label="GST number" hint={typeStays ? 'Leave empty if they have none. The customer type stays the same.' : undefined} error={fieldErrors.gstin || undefined}>
              <Input {...input('gstin')} maxLength={15} autoCapitalize="characters" spellCheck={false} className="tracking-[0.06em] uppercase tabular-nums" />
            </Field>
          ) : null}
          <Field label="Billing address" error={fieldErrors.billing_address || undefined}>
            <Textarea value={form.billing_address} onChange={(e) => set('billing_address', e.target.value)} rows={3} maxLength={500} />
          </Field>
          <Checkbox label="Shipping address is the same as billing" checked={form.shipping_same} onChange={(e) => set('shipping_same', e.target.checked)} className="min-h-11" />
          {form.shipping_same ? null : (
            <Field label="Shipping address" error={fieldErrors.shipping_address || undefined}>
              <Textarea value={form.shipping_address} onChange={(e) => set('shipping_address', e.target.value)} rows={3} maxLength={500} />
            </Field>
          )}
          <Field label="Assigned salesperson">
            <Select value={form.assigned_salesman_id} onChange={(e) => set('assigned_salesman_id', e.target.value)}>
              <option value="">No one yet</option>
              {executives.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.full_name}
                </option>
              ))}
            </Select>
          </Field>
        </form>
      </FloatingDialog>
    </>
  );
}
