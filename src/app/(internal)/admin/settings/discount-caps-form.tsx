'use client';

import { useState, useTransition } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { runSafeAction } from '@/lib/net-action';
import { discountCapsSchema, type DiscountCapsInput } from '@/lib/validation/employee';
import { saveDiscountCaps } from './actions';

export function DiscountCapsForm({ initial }: { initial: DiscountCapsInput }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { register, handleSubmit, formState } = useForm<DiscountCapsInput>({ resolver: zodResolver(discountCapsSchema), defaultValues: initial });
  const e = formState.errors;

  return (
    <form
      noValidate
      onSubmit={handleSubmit((data) =>
        start(async () => {
          const res = await runSafeAction(() => saveDiscountCaps(data));
          setMsg(res.ok ? { ok: true, text: 'Limits saved.' } : { ok: false, text: res.error });
        }),
      )}
    >
      <Card>
        <CardHeader>
          <CardTitle>Discount limits</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-muted">
            The most each person can discount a line. A bigger one is refused when it is added. You have no limit.
          </p>
          <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
            <Field label="Sales staff max discount (%)" error={e.sales_max_pct?.message}>
              <Input type="number" inputMode="decimal" autoComplete="off" step="0.5" min="0" max="100" {...register('sales_max_pct', { valueAsNumber: true })} />
            </Field>
            <Field label="Manager max discount (%)" error={e.manager_max_pct?.message}>
              <Input type="number" inputMode="decimal" autoComplete="off" step="0.5" min="0" max="100" {...register('manager_max_pct', { valueAsNumber: true })} />
            </Field>
          </div>
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : null} Save limits
            </Button>
            <span role="status" className={msg?.ok === false ? 'text-sm text-danger' : 'text-sm text-ok'}>
              {msg?.text}
            </span>
          </div>
        </CardContent>
      </Card>
    </form>
  );
}
