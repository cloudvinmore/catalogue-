'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, Loader2, X } from 'lucide-react';
import { reviewDiscountApprovalAction } from '@/app/(internal)/orders/actions';
import { SegmentBadge } from '@/components/customer-badges';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { ErrorNotice } from '@/components/ui/notice';
import type { Segment } from '@/lib/customer-shared';
import { formatPct, type DiscountApprovalRow } from '@/lib/discounts-shared';
import { formatRupees } from '@/lib/money';

const when = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

/** Discount requests this person can decide. Rendered only on the Discounts tab, which only reviewers get. */
export function DiscountQueue({ rows }: { rows: DiscountApprovalRow[] }) {
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((r) => (
        <li key={r.orderId}>
          <DiscountRequest row={r} />
        </li>
      ))}
    </ul>
  );
}

function DiscountRequest({ row }: { row: DiscountApprovalRow }) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'APPROVED' | 'REJECTED' | null>(null);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = row.docNumber ?? (row.status === 'DRAFT' ? 'Draft order' : 'PI in progress');
  const customer = row.businessName || row.customerName;
  const noteId = `discount-note-${row.orderId}`;

  async function decide(decision: 'APPROVED' | 'REJECTED') {
    setBusy(decision);
    setError(null);
    try {
      const res = await reviewDiscountApprovalAction({ orderId: row.orderId, decision, note: note.trim(), seenPct: row.pct });
      if (!res.ok) {
        setError(res.error);
        router.refresh();
        return;
      }
      setDone(true);
      showFlash(decision === 'APPROVED' ? `Discount approved for ${customer}.` : `Discount rejected for ${customer}.`);
      refreshPendingCounts();
      router.refresh();
    } catch {
      setError('The connection dropped before the server answered. Reconnect, then reload this list before trying again.');
    } finally {
      setBusy(null);
    }
  }

  if (done) return null;

  return (
    <article className="flex flex-col gap-3.5 rounded-card border border-line bg-surface p-4 sm:p-5" aria-label={`${title}, ${customer}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="font-semibold text-ink tabular-nums">{title}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-ink-2">
            <span className="break-words">{customer}</span>
            <SegmentBadge segment={row.segment as Segment} short />
          </p>
          <p className="mt-0.5 text-xs text-muted tabular-nums">
            Salesperson: {row.salesperson ?? 'Staff'}
            {row.requestedAt ? ` · ${when.format(new Date(row.requestedAt))}` : ''}
          </p>
        </div>
        <dl className="flex shrink-0 gap-5 sm:text-right">
          <div>
            <dt className="text-xs text-muted">Discount</dt>
            <dd className="text-lg font-semibold text-accent-strong tabular-nums">{formatPct(row.pct)}</dd>
            <dd className="text-xs text-muted tabular-nums">{formatRupees(row.amountOff)} off</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Order total</dt>
            <dd className="text-lg font-semibold text-ink tabular-nums">{formatRupees(row.total)}</dd>
            <dd className="text-xs text-muted tabular-nums">
              {row.itemCount} {row.itemCount === 1 ? 'item' : 'items'}
            </dd>
          </div>
        </dl>
      </div>

      {row.note ? <p className="rounded-field bg-tint/60 px-3 py-2.5 text-sm leading-relaxed text-ink-2 break-words">Reason: {row.note}</p> : null}

      <div className="flex flex-col gap-1.5">
        <label htmlFor={noteId} className="text-[13px] font-semibold text-ink-2">
          Note (optional)
        </label>
        <Input id={noteId} name={noteId} autoComplete="off" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>

      {error ? <ErrorNotice title="Not saved">{error}</ErrorNotice> : null}

      <div className="flex flex-wrap items-center gap-2.5">
        <Button onClick={() => decide('APPROVED')} disabled={busy !== null}>
          {busy === 'APPROVED' ? <Loader2 className="animate-spin" /> : <Check />} Approve
        </Button>
        <Button variant="outline" onClick={() => decide('REJECTED')} disabled={busy !== null}>
          {busy === 'REJECTED' ? <Loader2 className="animate-spin" /> : <X />} Reject
        </Button>
        <Link href={`/orders/${row.orderId}`} className="hit-44 ml-auto inline-flex items-center text-sm font-semibold text-primary underline-offset-4 hover:underline">
          View Order →
        </Link>
      </div>
    </article>
  );
}
