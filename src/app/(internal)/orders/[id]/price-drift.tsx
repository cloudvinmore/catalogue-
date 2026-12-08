'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, RefreshCw, TriangleAlert } from 'lucide-react';
import { repriceDraftOrderAction } from '@/app/(internal)/orders/actions';
import { showFlash } from '@/components/flash';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/notice';
import { formatRupees, round2 } from '@/lib/money';
import type { OrderStatus, PriceDrift } from '@/lib/orders-shared';

/** How many changed lines are listed before the rest fold away. */
const SHOWN = 4;

function Change({ d }: { d: PriceDrift }) {
  const diff = d.newRate === null ? 0 : round2(d.newRate - d.oldRate);
  return (
    <li className="text-sm text-ink tabular-nums break-words">
      <span className="font-semibold">
        {d.name}
        {d.color ? ` (${d.color})` : ''}
      </span>
      :{' '}
      {d.newRate === null ? (
        <span className="text-ink-2">No longer available, kept at {formatRupees(d.oldRate)}</span>
      ) : (
        <>
          {formatRupees(d.oldRate)} → {formatRupees(d.newRate)}{' '}
          <span className="text-ink-2">
            ({diff > 0 ? '+' : '−'}
            {formatRupees(Math.abs(diff))})
          </span>
        </>
      )}
    </li>
  );
}

/**
 * Above the lines of a draft or quotation whose saved rates are no longer the catalogue's. One tap reprices on the server;
 * what that means for each status is said next to the button. Locked PIs never get this.
 */
export function PriceDriftBanner({ orderId, drift, status, canUpdate }: { orderId: string; drift: PriceDrift[]; status: OrderStatus; canUpdate: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = drift.filter((d) => d.newRate !== null).length;
  const first = drift.slice(0, SHOWN);
  const rest = drift.slice(SHOWN);
  const label = status === 'DRAFT' ? 'Update to Latest Prices' : status === 'QUOTATION_SENT' ? 'Revise with latest prices' : 'Back to draft and update prices';
  const after =
    status === 'QUOTATION_SENT'
      ? 'The quotation you sent stays as it is; a revision gets the new prices.'
      : status === 'DRAFT'
        ? 'Quantities and discounts stay as they are.'
        : 'Stock will need to be checked again.';

  async function reprice() {
    setBusy(true);
    setError(null);
    try {
      const res = await repriceDraftOrderAction(orderId);
      if (!res.ok) {
        setError(res.error);
        router.refresh();
        return;
      }
      showFlash('Prices updated to latest catalogue rates');
      if (res.data.orderId !== orderId) router.push(`/orders/${res.data.orderId}`);
      else router.refresh();
    } catch {
      setError('The connection dropped before the server answered. Reconnect, then check the rates here before trying again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="drift-h" className="flex flex-col gap-3 rounded-card border border-accent/30 bg-accent/[0.08] p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <TriangleAlert className="mt-0.5 size-5 shrink-0 text-accent-strong" aria-hidden />
        <h2 id="drift-h" className="font-semibold text-accent-strong tabular-nums">
          {drift.length === 1 ? '1 item has' : `${drift.length} items have`} a different price in the catalogue now
        </h2>
      </div>
      <ul className="flex flex-col gap-1.5">
        {first.map((d) => (
          <Change key={d.itemId} d={d} />
        ))}
      </ul>
      {rest.length ? (
        <details>
          <summary className="hit-44 cursor-pointer text-sm font-semibold text-accent-strong">Show {rest.length} more</summary>
          <ul className="mt-2 flex flex-col gap-1.5">
            {rest.map((d) => (
              <Change key={d.itemId} d={d} />
            ))}
          </ul>
        </details>
      ) : null}
      {error ? <ErrorNotice title="Prices were not updated">{error}</ErrorNotice> : null}
      {canUpdate && changed ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button onClick={reprice} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />} {label}
          </Button>
          <p className="text-xs text-ink-2">{after}</p>
        </div>
      ) : null}
    </section>
  );
}
