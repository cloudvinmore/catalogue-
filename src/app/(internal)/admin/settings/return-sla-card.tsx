'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { showFlash } from '@/components/flash';
import { Field, Input } from '@/components/ui/form';
import { DialogFooterActions, useSettingsDialog } from '@/components/ui/settings-dialog';
import { runSafeAction } from '@/lib/net-action';
import { saveReturnSla } from './actions';

/** Content of a settings dialog: how long a picked-up return may wait for the warehouse before the manager is alerted (047). */
export function ReturnSlaCard({ initial }: { initial: number }) {
  const router = useRouter();
  const { formId, close } = useSettingsDialog();
  const [hours, setHours] = useState(String(initial));
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <>
      <form
        id={formId}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setMsg(null);
          const n = Number(hours);
          if (!Number.isInteger(n) || n < 1 || n > 720) return setMsg({ ok: false, text: 'Enter whole hours from 1 to 720.' });
          start(async () => {
            const res = await runSafeAction(() => saveReturnSla(n));
            if (!res.ok) return setMsg({ ok: false, text: res.error });
            showFlash('Return time limit saved');
            router.refresh();
            close();
          });
        }}
      >
        <Field label="Hours" hint="Applies to pickups from now on">
          <Input value={hours} onChange={(e) => setHours(e.target.value)} type="number" inputMode="numeric" min={1} max={720} name="return-sla-hours" autoComplete="off" disabled={pending} />
        </Field>
      </form>
      <DialogFooterActions pending={pending} message={msg} />
    </>
  );
}
