'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { showFlash } from '@/components/flash';
import { Field, Input } from '@/components/ui/form';
import { DialogFooterActions, useSettingsDialog } from '@/components/ui/settings-dialog';
import { runSafeAction } from '@/lib/net-action';
import { discountCapsSchema, type DiscountCapsInput } from '@/lib/validation/employee';
import { saveDiscountCaps } from './actions';

/** The most each role may discount a line (the owner has no limit). Content of a settings dialog. */
export function DiscountCapsForm({ initial }: { initial: DiscountCapsInput }) {
  const router = useRouter();
  const { formId, close } = useSettingsDialog();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { register, handleSubmit, formState } = useForm<DiscountCapsInput>({ resolver: zodResolver(discountCapsSchema), defaultValues: initial });
  const e = formState.errors;

  return (
    <>
      <form
        id={formId}
        noValidate
        className="grid gap-4"
        onSubmit={handleSubmit((data) =>
          start(async () => {
            setMsg(null);
            const res = await runSafeAction(() => saveDiscountCaps(data));
            if (!res.ok) return setMsg({ ok: false, text: res.error });
            showFlash('Discount limits saved');
            router.refresh();
            close();
          }),
        )}
      >
        <Field label="Sales staff max discount (%)" error={e.sales_max_pct?.message}>
          <Input type="number" inputMode="decimal" autoComplete="off" step="0.5" min="0" max="100" {...register('sales_max_pct', { valueAsNumber: true })} />
        </Field>
        <Field label="Manager max discount (%)" error={e.manager_max_pct?.message}>
          <Input type="number" inputMode="decimal" autoComplete="off" step="0.5" min="0" max="100" {...register('manager_max_pct', { valueAsNumber: true })} />
        </Field>
      </form>
      <DialogFooterActions pending={pending} message={msg} />
    </>
  );
}
