'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, CheckCircle2, Clock3, FileSpreadsheet, X, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { PillLinks } from '@/components/pill-links';
import { showFlash } from '@/components/flash';
import { formatRupees } from '@/lib/money';
import type { PaymentRow, PaymentVerificationStatus, PendingPaymentItem } from '@/lib/orders-shared';
import { cn } from '@/lib/utils';
import { verifyPaymentAction } from './actions';

const MODE_LABEL: Record<PaymentRow['mode'], string> = {
  PAYMENT_LINK: 'Payment link',
  CASH: 'Cash',
  BANK_TRANSFER: 'Bank transfer',
};

const fmtIst = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(iso));

export function ExportVerifiedPisButton({ className }: { className?: string }) {
  return (
    <a href="/api/orders/export-verified" download className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), className)}>
      <FileSpreadsheet className="size-4" aria-hidden /> Export Verified PIs (.xlsx)
    </a>
  );
}

export function VerificationStatusBadge({
  status,
  verifiedByName,
  verifiedAt,
  note,
  gatePass,
}: {
  status: PaymentVerificationStatus;
  gatePass?: string | null;
  verifiedByName?: string | null;
  verifiedAt?: string | null;
  note?: string | null;
}) {
  if (status === 'VERIFIED') {
    return (
      <div className="mt-1 flex flex-col gap-0.5">
        <Badge className="self-start border-ok/30 bg-ok/[0.08] text-ok">
          <CheckCircle2 className="size-3.5" aria-hidden /> Payment Verified · Sent to Warehouse{gatePass ? ` (${gatePass})` : ""}
        </Badge>
        {(verifiedByName || verifiedAt || note) ? (
          <p className="text-[11px] text-muted tabular-nums">
            {verifiedByName ? `Verified by ${verifiedByName}` : 'Verified'}
            {verifiedAt ? ` · ${fmtIst(verifiedAt)}` : ''}
            {note ? ` · ${note}` : ''}
          </p>
        ) : null}
      </div>
    );
  }
  if (status === 'REJECTED') {
    return (
      <div className="mt-1 flex flex-col gap-0.5">
        <Badge className="self-start border-danger/30 bg-danger/[0.08] text-danger">
          <XCircle className="size-3.5" aria-hidden /> Rejected
        </Badge>
        {note ? <p className="text-[11px] text-danger">{note}</p> : null}
      </div>
    );
  }
  return (
    <div className="mt-1">
      <Badge className="border-accent/35 bg-accent/[0.08] text-accent-strong">
        <Clock3 className="size-3.5" aria-hidden /> Pending verification
      </Badge>
    </div>
  );
}

export function PaymentVerifyButtons({ paymentId, status }: { paymentId: string; status: PaymentVerificationStatus }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [rejectOpen, setRejectOpen] = useState(false);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);

  if (status === 'VERIFIED') return null;

  const submit = (nextStatus: 'VERIFIED' | 'REJECTED') => {
    setErr(null);
    start(async () => {
      const res = await verifyPaymentAction({ paymentId, status: nextStatus, note: note.trim() || undefined });
      if (!res.ok) {
        setErr(res.error);
        return;
      }
      setRejectOpen(false);
      setNote('');
      showFlash(nextStatus === 'VERIFIED' ? 'Payment verified and unlocked for warehouse despatch.' : 'Payment marked rejected.');
      router.refresh();
    });
  };

  return (
    <div className="mt-2 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={pending} onClick={() => submit('VERIFIED')} className="h-10 rounded-full px-4 text-[13px]">
          <Check className="size-3.5" aria-hidden /> Verify & Send to Warehouse ✓
        </Button>
        {!rejectOpen ? (
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => setRejectOpen(true)} className="h-9 rounded-full px-3 text-xs text-danger hover:bg-danger/10 hover:text-danger">
            <X className="size-3.5" aria-hidden /> Reject
          </Button>
        ) : null}
      </div>
      {rejectOpen ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value.slice(0, 500))}
            placeholder="Reason (e.g. UTR mismatch, cheque uncleared)…"
            className="h-9 max-w-xs text-xs"
            disabled={pending}
          />
          <Button variant="destructive" size="sm" disabled={pending} onClick={() => submit('REJECTED')} className="h-9 rounded-full px-3 text-xs">
            Confirm reject
          </Button>
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => setRejectOpen(false)} className="h-9 rounded-full px-2.5 text-xs">
            Cancel
          </Button>
        </div>
      ) : null}
      {err ? <p role="alert" className="text-xs text-danger">{err}</p> : null}
    </div>
  );
}

const FILTER_OPTIONS = [
  ['PENDING', 'Pending verification'],
  ['VERIFIED', 'Verified'],
  ['REJECTED', 'Rejected'],
  ['ALL', 'All payments'],
] as const;

export function PaymentsToVerifyView({
  items,
  vstatus,
}: {
  items: PendingPaymentItem[];
  vstatus: 'PENDING' | 'VERIFIED' | 'REJECTED' | 'ALL';
}) {
  return (
    <section aria-label="Accounts payment verification" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PillLinks
          label="Verification status"
          layoutId="verify-pay-pill"
          current={vstatus}
          items={FILTER_OPTIONS.map(([key, label]) => ({
            key,
            label,
            href: `/orders?group=verify&vstatus=${key}`,
          }))}
        />
      </div>

      {items.length === 0 ? (
        <div className="rounded-panel border border-dashed border-line-strong bg-surface p-8 text-center text-sm text-muted">
          {vstatus === 'PENDING' ? 'No pending advances to verify right now.' : 'No payments match this filter.'}
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <li key={item.paymentId} className="rounded-card border border-line bg-surface p-4 sm:p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/orders/${item.orderId}`} className="text-[15px] font-bold tracking-[0.01em] text-ink underline-offset-4 hover:text-primary hover:underline tabular-nums">
                      {item.docNumber}
                    </Link>
                    <Badge>{MODE_LABEL[item.mode]}</Badge>
                    {item.method ? <Badge>{item.method.toUpperCase()}</Badge> : null}
                  </div>
                  <p className="mt-1 font-semibold text-ink">{item.customerBusiness || item.customerName}</p>
                  <p className="mt-0.5 text-xs text-muted tabular-nums">
                    Recorded {fmtIst(item.recordedAt)}
                    {item.recordedByName ? ` by ${item.recordedByName}` : ''}
                    {item.utr ? ` · UTR ${item.utr}` : item.reference ? ` · ${item.reference}` : ''}
                  </p>
                  <VerificationStatusBadge
                    status={item.verifiedStatus}
                    verifiedByName={item.verifiedByName}
                    verifiedAt={item.verifiedAt}
                    note={item.verificationNote}
                  />
                  <PaymentVerifyButtons paymentId={item.paymentId} status={item.verifiedStatus} />
                </div>
                <div className="flex shrink-0 flex-row items-center justify-between gap-3 sm:flex-col sm:items-end">
                  <p className="text-lg font-bold text-ink tabular-nums">{formatRupees(item.amount)}</p>
                  <Link href={`/orders/${item.orderId}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                    Open PI
                  </Link>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
