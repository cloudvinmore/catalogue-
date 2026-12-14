'use client';

import { useState, useTransition } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { saveSalespersonDealerApproval } from './actions';

/** Owner only: one tap lets salespeople approve the dealers they invited, or stops it at once (043). */
export function SalespersonApprovalCard({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const change = (next: boolean) => {
    setOn(next);
    setMsg(null);
    start(async () => {
      const res = await saveSalespersonDealerApproval(next).catch(() => ({ ok: false as const, error: 'No connection. Check the network and try again.' }));
      if (!res.ok) setOn(!next);
      setMsg(res.ok ? { ok: true, text: next ? 'Switched on.' : 'Switched off.' } : { ok: false, text: res.error });
    });
  };

  return (
    <Card>
      <CardContent className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="sales-approval-h" className="font-semibold">
            Salesperson instant dealer approval
          </h2>
          <p id="sales-approval-note" className="mt-1 text-sm text-pretty text-muted">
            Allow salespeople to approve dealers they invited on the spot, locked strictly to MRP (GST incl.). Only managers and the owner can change pricing later.
          </p>
          <p role="status" className={msg?.ok === false ? 'mt-2 text-sm text-danger' : 'mt-2 text-sm text-ok'}>
            {msg?.text}
          </p>
        </div>
        {/* The margin gives the 28px control its 44px touch area. */}
        <Switch className="mt-2" checked={on} onCheckedChange={change} disabled={pending} aria-labelledby="sales-approval-h" aria-describedby="sales-approval-note" />
      </CardContent>
    </Card>
  );
}
