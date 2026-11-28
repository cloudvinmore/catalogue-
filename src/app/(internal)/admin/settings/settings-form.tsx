'use client';

import { useState, useTransition } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Textarea } from '@/components/ui/form';
import { formatINR } from '@/lib/money';
import { settingsSchema, type SettingsInput } from '@/lib/validation/employee';
import { saveSettings } from './actions';

export function SettingsForm({ initial }: { initial: SettingsInput }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { register, handleSubmit, watch, formState } = useForm<SettingsInput>({ resolver: zodResolver(settingsSchema), defaultValues: initial });
  const e = formState.errors;
  const rate = Number(watch('default_advance_discount_rate')) || 0;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={handleSubmit((data) =>
        start(async () => {
          const res = await saveSettings(data);
          setMsg(res.ok ? { ok: true, text: 'Settings saved.' } : { ok: false, text: res.error });
        }),
      )}
    >
      <Card>
        <CardHeader>
          <CardTitle>Advance payment discount</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-[200px_1fr] sm:items-start">
          <Field label="Discount on advance (%)" error={e.default_advance_discount_rate?.message}>
            <Input type="number" step="0.5" min="0" max="50" {...register('default_advance_discount_rate', { valueAsNumber: true })} />
          </Field>
          <p className="text-sm text-muted sm:pt-7">
            Applied only to the advance actually paid. Example on an order of {formatINR(100000, { whole: true })}: an advance of{' '}
            {formatINR(50000, { whole: true })} earns {formatINR((50000 * rate) / 100, { whole: true })} off, leaving{' '}
            {formatINR(100000 - 50000 - (50000 * rate) / 100, { whole: true })} to pay.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Company details on PDFs</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <Field label="Company name" error={e.company_profile?.name?.message}>
            <Input {...register('company_profile.name')} />
          </Field>
          <Field label="GSTIN" error={e.company_profile?.gstin?.message}>
            <Input {...register('company_profile.gstin')} className="uppercase" maxLength={15} />
          </Field>
          <Field label="Phone">
            <Input {...register('company_profile.phone')} />
          </Field>
          <Field label="Address" className="sm:col-span-3">
            <Textarea rows={2} {...register('company_profile.address')} />
          </Field>
          <Field label="State" hint="Used to decide CGST+SGST or IGST">
            <Input {...register('company_profile.state')} />
          </Field>
          <Field label="State code" error={e.company_profile?.state_code?.message}>
            <Input {...register('company_profile.state_code')} maxLength={2} />
          </Field>
          <Field label="Email">
            <Input type="email" {...register('company_profile.email')} />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Bank details on proforma invoices</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <Field label="Account name">
            <Input {...register('company_bank_details.account_name')} />
          </Field>
          <Field label="Bank">
            <Input {...register('company_bank_details.bank_name')} />
          </Field>
          <Field label="Branch">
            <Input {...register('company_bank_details.branch')} />
          </Field>
          <Field label="Account number">
            <Input {...register('company_bank_details.account_number')} inputMode="numeric" />
          </Field>
          <Field label="IFSC" error={e.company_bank_details?.ifsc?.message}>
            <Input {...register('company_bank_details.ifsc')} className="uppercase" maxLength={11} />
          </Field>
          <Field label="UPI ID">
            <Input {...register('company_bank_details.upi_id')} />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Document text</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4">
          <Field label="Quotation disclaimer" error={e.quotation_disclaimer?.message}>
            <Input {...register('quotation_disclaimer')} />
          </Field>
          <Field label="Proforma invoice terms" error={e.pi_terms?.message}>
            <Textarea rows={5} {...register('pi_terms')} />
          </Field>
        </CardContent>
      </Card>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : null} Save settings
        </Button>
        {msg ? <span className={msg.ok ? 'text-sm text-ok' : 'text-sm text-danger'}>{msg.text}</span> : null}
      </div>
    </form>
  );
}
