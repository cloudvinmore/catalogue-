'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { showFlash } from '@/components/flash';
import { Field, Input, Textarea } from '@/components/ui/form';
import { DialogFooterActions, useSettingsDialog } from '@/components/ui/settings-dialog';
import { runSafeAction } from '@/lib/net-action';
import { settingsSchema, type SettingsInput } from '@/lib/validation/employee';
import { saveSettings } from './actions';

export type SettingsSection = 'company' | 'bank' | 'terms';

/**
 * One section of the company settings, inside a settings dialog. `saveSettings` still receives the whole `SettingsInput`: the
 * sections not on screen keep the values they were opened with (react-hook-form holds every default, drawn or not).
 */
export function SettingsForm({ initial, section }: { initial: SettingsInput; section: SettingsSection }) {
  const router = useRouter();
  const { formId, close } = useSettingsDialog();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { register, handleSubmit, formState } = useForm<SettingsInput>({ resolver: zodResolver(settingsSchema), defaultValues: initial });
  const e = formState.errors;

  return (
    <>
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={handleSubmit(
          (data) =>
            start(async () => {
              setMsg(null);
              const res = await runSafeAction(() => saveSettings(data));
              if (!res.ok) return setMsg({ ok: false, text: res.error });
              showFlash('Settings saved');
              router.refresh();
              close();
            }),
          // A problem in a section that is not on screen must still be said somewhere.
          (errors) => {
            const nested = [errors.company_profile, errors.company_bank_details].flatMap((g) => (g ? Object.values(g) : [])).map((x) => (x && typeof x === 'object' && 'message' in x ? String(x.message ?? '') : ''));
            const first = [...nested, errors.quotation_disclaimer?.message, errors.pi_terms?.message].find((t) => t);
            setMsg({ ok: false, text: first ?? 'Review the highlighted fields.' });
          },
        )}
      >
        {section === 'company' ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Company name" error={e.company_profile?.name?.message}>
              <Input {...register('company_profile.name')} />
            </Field>
            <Field label="GSTIN" error={e.company_profile?.gstin?.message}>
              <Input {...register('company_profile.gstin')} className="uppercase" maxLength={15} />
            </Field>
            <Field label="Phone">
              <Input type="tel" inputMode="tel" {...register('company_profile.phone')} />
            </Field>
            <Field label="Email">
              <Input type="email" {...register('company_profile.email')} />
            </Field>
            <Field label="Address" className="sm:col-span-2">
              <Textarea rows={2} {...register('company_profile.address')} />
            </Field>
            <Field label="State" hint="Decides CGST + SGST or IGST">
              <Input {...register('company_profile.state')} />
            </Field>
            <Field label="State code" error={e.company_profile?.state_code?.message}>
              <Input {...register('company_profile.state_code')} maxLength={2} />
            </Field>
          </div>
        ) : null}

        {section === 'bank' ? (
          <div className="grid gap-4 sm:grid-cols-2">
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
          </div>
        ) : null}

        {section === 'terms' ? (
          <div className="grid gap-4">
            <Field label="Quotation disclaimer" error={e.quotation_disclaimer?.message}>
              <Input {...register('quotation_disclaimer')} />
            </Field>
            <Field label="Proforma invoice terms" error={e.pi_terms?.message}>
              <Textarea rows={6} {...register('pi_terms')} />
            </Field>
          </div>
        ) : null}
      </form>
      <DialogFooterActions pending={pending} message={msg} />
    </>
  );
}
