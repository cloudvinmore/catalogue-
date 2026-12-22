'use client';

import { useState } from 'react';
import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { OFFLINE_ERROR } from '@/lib/net-action';

/**
 * Downloads the price-free handover voucher of a ticket (047). Fetched with the page's own session, so it also works in an
 * installed app. A ticket is about one item; the quantity can be changed for spare parts before printing.
 */
export function VoucherButton({ complaintId, tokenNo, quiet = false }: { complaintId: string; tokenNo: string; /** A slim row for the end of a ticket page, instead of its own card. */ quiet?: boolean }) {
  const [qty, setQty] = useState('1');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function print(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const n = Number(qty);
    if (!Number.isInteger(n) || n < 1 || n > 999) return setError('Enter a quantity from 1 to 999.');
    setBusy(true);
    try {
      const res = await fetch(`/api/complaints/${complaintId}/voucher?qty=${n}`, { cache: 'no-store' });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        return setError(body?.error ?? 'Unable to prepare the voucher. Please try again.');
      }
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `Handover-${tokenNo}.pdf`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setError(OFFLINE_ERROR);
    } finally {
      setBusy(false);
    }
  }

  if (quiet) {
    return (
      <form onSubmit={print} noValidate aria-label="Handover voucher" className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 rounded-card border border-line bg-surface px-4 py-3.5">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold">Handover voucher</h2>
          <p className="mt-0.5 text-xs text-muted">One page for the dealer to sign. No prices.</p>
        </div>
        <div className="flex items-end gap-2">
          <Field label="Qty" className="w-20">
            <Input value={qty} onChange={(e) => setQty(e.target.value)} type="number" inputMode="numeric" min={1} max={999} name="qty" autoComplete="off" disabled={busy} />
          </Field>
          <Button type="submit" variant="outline" size="sm" disabled={busy} className="h-11">
            <Printer aria-hidden /> {busy ? 'Preparing…' : 'Print'}
          </Button>
        </div>
        {error ? (
          <p role="alert" className="basis-full text-sm text-danger">
            {error}
          </p>
        ) : null}
      </form>
    );
  }

  return (
    <form onSubmit={print} noValidate aria-label="Handover voucher" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5">
      <div>
        <h2 className="font-display text-xl font-bold tracking-[-0.02em]">Handover voucher</h2>
        <p className="mt-1 text-sm text-pretty text-muted">One page for the dealer to sign and seal. No prices on it.</p>
      </div>
      <Field label="Quantity" className="max-w-32">
        <Input value={qty} onChange={(e) => setQty(e.target.value)} type="number" inputMode="numeric" min={1} max={999} name="qty" autoComplete="off" disabled={busy} />
      </Field>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" variant="outline" size="lg" disabled={busy}>
          <Printer aria-hidden /> {busy ? 'Preparing…' : 'Print handover voucher'}
        </Button>
      </div>
    </form>
  );
}
