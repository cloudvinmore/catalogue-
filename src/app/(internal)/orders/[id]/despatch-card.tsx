'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Truck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { showFlash } from '@/components/flash';
import type { DespatchStage } from '@/lib/orders';
import { sendToWarehouseAction } from '../actions';

const STAGES: { key: DespatchStage[]; label: string }[] = [
  { key: ['READY_FOR_PACKING', 'PACKING'], label: 'Sent to Warehouse · Ready to Load' },
  { key: ['LOADED_GATE_PASS_ISSUED'], label: 'Gate Pass Issued' },
  { key: ['EXITED_GATE'], label: 'Exited Gate' },
];

/** Price-free despatch progress for a locked PI. Shows the gate pass number and the three stages, nothing else. */
export function DespatchStatusCard({ passNumber, status }: { passNumber: string; status: DespatchStage }) {
  const at = STAGES.findIndex((s) => s.key.includes(status));
  return (
    <section aria-label="Warehouse despatch" className="flex flex-col gap-3 rounded-card border border-ok/30 bg-ok/[0.06] p-4 sm:p-5">
      <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ok">
        <Truck className="size-4" aria-hidden /> {STAGES[Math.max(at, 0)].label}
        <span className="tabular-nums text-ink">({passNumber})</span>
      </p>
      <ol className="flex flex-wrap gap-2 text-xs font-semibold">
        {STAGES.map((s, i) => (
          <li
            key={s.label}
            aria-current={i === at ? 'step' : undefined}
            className={i <= at ? 'inline-flex items-center gap-1 rounded-full border border-ok/30 bg-surface px-3 py-1 text-ok' : 'inline-flex items-center rounded-full border border-line bg-surface px-3 py-1 text-muted'}
          >
            {i <= at ? <CheckCircle2 className="size-3.5" aria-hidden /> : null}
            {s.label.replace('Sent to Warehouse · ', '')}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Optional: the owner or a manager sends a locked PI to the warehouse before Accounts has verified a payment. */
export function SendToWarehouseCard({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <section aria-label="Send to warehouse" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 sm:p-5">
      <div>
        <p className="font-semibold text-ink">Send to Warehouse</p>
        <p className="mt-0.5 text-sm text-muted">Normally the PI goes to the warehouse when Accounts verifies the advance. Send it now only if you have already cleared it.</p>
      </div>
      <Input
        value={note}
        onChange={(e) => setNote(e.target.value.slice(0, 500))}
        placeholder="Note for the warehouse (optional, no prices or phone numbers)…"
        aria-label="Note for the warehouse"
        disabled={pending}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          disabled={pending}
          onClick={() => {
            setErr(null);
            start(async () => {
              const r = await sendToWarehouseAction({ orderId, note: note.trim() || undefined });
              if (!r.ok) return setErr(r.error);
              showFlash('Sent to the warehouse.');
              router.refresh();
            });
          }}
        >
          <Truck className="size-4" aria-hidden /> {pending ? 'Sending…' : 'Send to Warehouse'}
        </Button>
        {err ? <p role="alert" className="text-sm text-danger">{err}</p> : null}
      </div>
    </section>
  );
}
