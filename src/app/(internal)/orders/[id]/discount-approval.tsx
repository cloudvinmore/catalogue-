'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { BadgeCheck, Clock3, Percent, Send } from 'lucide-react';
import { requestDiscountApprovalAction } from '@/app/(internal)/orders/actions';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/form';
import { ErrorNotice } from '@/components/ui/notice';
import { formatPct, type Approver, type DiscountGate } from '@/lib/discounts-shared';

/**
 * Shown on an order that is not locked yet when a line is discounted beyond this person's limit: ask for approval, wait,
 * or see who approved it. The database refuses the PI lock on its own; this only says why and offers the next step.
 */
export function DiscountApprovalCard({
  orderId,
  gate,
  pct,
  cap,
  approver,
}: {
  orderId: string;
  gate: Exclude<DiscountGate, { state: 'clear' }>;
  pct: number;
  cap: number;
  approver: Approver;
}) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function request() {
    setBusy(true);
    setError(null);
    try {
      const res = await requestDiscountApprovalAction({ orderId, note: note.trim() });
      if (!res.ok) return setError(res.error);
      showFlash(res.data.needsOwner ? 'Sent to the Owner for approval.' : 'Sent for approval.');
      refreshPendingCounts();
      router.refresh();
    } catch {
      setError('The connection dropped before the server answered. Reconnect, then check the status here before trying again.');
    } finally {
      setBusy(false);
    }
  }

  if (gate.state === 'approved') {
    return (
      <section role="status" className="flex items-start gap-3 rounded-card border border-ok/25 bg-ok/[0.06] p-4 sm:p-5">
        <BadgeCheck className="mt-0.5 size-5 shrink-0 text-ok" aria-hidden />
        <div className="min-w-0">
          <p className="font-semibold text-ok">Discount Approved by {gate.reviewedBy ?? approver}</p>
          <p className="mt-0.5 text-sm text-ink-2 tabular-nums">Covers up to {formatPct(gate.coversPct)} on any line. Raising it needs a new approval.</p>
          {gate.note ? <p className="mt-1.5 text-sm text-ink break-words">{gate.note}</p> : null}
        </div>
      </section>
    );
  }

  if (gate.state === 'pending') {
    return (
      <section role="status" className="flex items-start gap-3 rounded-card border border-accent/30 bg-accent/[0.08] p-4 sm:p-5">
        <Clock3 className="mt-0.5 size-5 shrink-0 text-accent-strong" aria-hidden />
        <div className="min-w-0">
          <p className="font-semibold text-accent-strong">Discount Approval Pending · Waiting for Manager / Owner</p>
          <p className="mt-0.5 text-sm text-ink-2 tabular-nums">
            {formatPct(pct)} requested; your limit is {formatPct(cap)}. {approver === 'Owner' ? 'The Owner decides this one.' : 'Your manager or the Owner can decide.'}
          </p>
          {gate.note ? <p className="mt-1.5 text-sm text-ink break-words">Your reason: {gate.note}</p> : null}
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="discount-approval-h" className="flex flex-col gap-3 rounded-card border border-accent/30 bg-accent/[0.08] p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <Percent className="mt-0.5 size-5 shrink-0 text-accent-strong" aria-hidden />
        <div className="min-w-0">
          <h2 id="discount-approval-h" className="font-semibold text-accent-strong">
            {gate.rejected ? `Discount request rejected${gate.reviewedBy ? ` by ${gate.reviewedBy}` : ''}` : 'Discount approval not sent yet'}
          </h2>
          {gate.rejected && gate.note ? <p className="mt-1 text-sm text-ink break-words">{gate.note}</p> : null}
          <p className="mt-0.5 text-sm text-ink-2 tabular-nums">
            A line has {formatPct(pct)} off and your limit is {formatPct(cap)}. {approver} approval is needed before the PI can be locked
            {gate.rejected ? '. Lower the discount, or ask again.' : `. The ${approver} sees nothing until you send the request.`}
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="discount-reason" className="text-[13px] font-semibold text-ink-2">
          Reason (optional)
        </label>
        <Textarea id="discount-reason" name="discount-reason" autoComplete="off" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: bulk order for a new showroom…" />
      </div>
      {error ? <ErrorNotice title="Request not sent">{error}</ErrorNotice> : null}
      <Button className="self-start" onClick={request} disabled={busy}>
        <Send /> {busy ? 'Sending…' : 'Request Discount Approval'}
      </Button>
    </section>
  );
}
