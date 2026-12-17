'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { saveReturnSla } from './actions';

/** Owner only: how long a picked-up return may wait for the warehouse before the manager is alerted (047). */
export function ReturnSlaCard({ initial }: { initial: number }) {
  const [hours, setHours] = useState(String(initial));
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function save(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const n = Number(hours);
    if (!Number.isInteger(n) || n < 1 || n > 720) return setMsg({ ok: false, text: 'Enter whole hours from 1 to 720.' });
    start(async () => {
      const res = await saveReturnSla(n).catch(() => ({ ok: false as const, error: 'No connection. Check the network and try again.' }));
      setMsg(res.ok ? { ok: true, text: 'Saved.' } : { ok: false, text: res.error });
    });
  }

  return (
    <Card>
      <CardContent>
        <form onSubmit={save} noValidate aria-labelledby="return-sla-h">
          <h2 id="return-sla-h" className="font-semibold">
            Return SLA
          </h2>
          <p className="mt-1 text-sm text-pretty text-muted">If a picked-up return is not confirmed by the warehouse in this time, the warehouse manager is alerted once. Applies to pickups from now on.</p>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <Field label="Hours" className="w-28">
              <Input value={hours} onChange={(e) => setHours(e.target.value)} type="number" inputMode="numeric" min={1} max={720} name="return-sla-hours" autoComplete="off" disabled={pending} />
            </Field>
            <Button type="submit" variant="outline" disabled={pending}>
              {pending ? 'Saving…' : 'Save'}
            </Button>
          </div>
          <p role="status" className={msg?.ok === false ? 'mt-2 text-sm text-danger' : 'mt-2 text-sm text-ok'}>
            {msg?.text}
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
