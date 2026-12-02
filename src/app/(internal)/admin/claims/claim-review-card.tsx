'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { CLAIM_STATUS_LABEL, CLAIM_TRANSITIONS, CLAIM_TYPE_LABEL, type ClaimStatus, type ClaimType } from '@/lib/validation/claim';
import { ClaimStatusBadge } from '@/components/claim-status-badge';
import { ClaimVideo } from '@/components/claim-video';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/form';
import { reviewClaim } from '@/app/(internal)/claims/actions';

export type AdminClaim = {
  id: string;
  orderId: string | null;
  orderDocNumber: string | null;
  sku: string | null;
  quantity: number;
  productName: string | null;
  customerId: string | null;
  customerName: string | null;
  productId: string | null;
  claimType: ClaimType;
  status: ClaimStatus;
  photos: string[];
  /** Signed URL of the optional short clip. */
  video: string | null;
  notes: string | null;
  resolutionNote: string | null;
  loggedBy: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
};

const ACTION_LABEL: Record<ClaimStatus, string> = {
  OPEN: 'Move back to open',
  UNDER_REVIEW: 'Start review',
  RESOLVED: 'Mark resolved',
  REJECTED: 'Reject',
};
const actionLabel = (from: ClaimStatus, to: ClaimStatus) =>
  to === 'UNDER_REVIEW' && (from === 'RESOLVED' || from === 'REJECTED') ? 'Reopen review' : ACTION_LABEL[to];

const fmt = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

export function ClaimReviewCard({ claim }: { claim: AdminClaim }) {
  const router = useRouter();
  const [note, setNote] = useState(claim.resolutionNote ?? '');
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const move = (status: ClaimStatus) =>
    start(async () => {
      setError(null);
      const res = await reviewClaim({ id: claim.id, status, resolution_note: note });
      if (!res.ok) return setError(res.error);
      router.refresh();
    });

  return (
    <article className="rounded-lg border border-line bg-surface p-3">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="flex flex-wrap items-center gap-2 font-semibold">
            {CLAIM_TYPE_LABEL[claim.claimType].label} <ClaimStatusBadge status={claim.status} />
          </p>
          <p className="text-sm">
            {claim.productId ? (
              <Link href={`/products/${claim.productId}`} className="underline underline-offset-2">
                {claim.productName ?? 'Product'}
              </Link>
            ) : (
              <span className="text-muted">Unknown product</span>
            )}{' '}
            <span className="tabular-nums tracking-[0.03em] text-muted">{claim.sku ?? ''}</span>
            {' · '}
            <span className="text-xs font-medium text-ink-2 tabular-nums">Qty {claim.quantity}</span>
          </p>
        </div>
        <p className="text-xs text-muted sm:text-right">
          {fmt.format(new Date(claim.createdAt))}
          <span className="sm:block"> · by {claim.loggedBy}</span>
          {claim.orderId && claim.orderDocNumber ? (
            <span className="sm:block">
              {' '}
              · order{' '}
              <Link href={`/orders/${claim.orderId}`} className="font-semibold text-primary underline underline-offset-2 tabular-nums">
                {claim.orderDocNumber}
              </Link>
            </span>
          ) : null}
          {claim.customerId ? (
            <span className="sm:block">
              {' '}
              · customer{' '}
              <Link href={`/customers/${claim.customerId}`} className="underline underline-offset-2">
                {claim.customerName ?? 'View'}
              </Link>
            </span>
          ) : null}
        </p>
      </header>

      {claim.photos.length ? (
        <div className="mt-3 flex gap-2 overflow-x-auto">
          {claim.photos.map((src, i) => (
            <a key={src} href={src} target="_blank" rel="noreferrer" className="size-24 shrink-0 overflow-hidden rounded-md border border-line bg-surface">
              <img src={src} alt={`Claim photo ${i + 1}`} loading="lazy" className="size-full object-cover" />
            </a>
          ))}
        </div>
      ) : null}

      {claim.video ? <ClaimVideo src={claim.video} className="mt-3" /> : null}

      {claim.notes ? <p className="mt-3 text-sm whitespace-pre-line">{claim.notes}</p> : null}

      <div className="mt-3 flex flex-col gap-2 border-t border-line pt-3">
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} placeholder="Review note (shown to the person who logged it)" aria-label="Review note" />
        <div className="flex flex-wrap items-center gap-2">
          {CLAIM_TRANSITIONS[claim.status].map((s) => (
            <Button
              key={s}
              size="sm"
              variant={s === 'RESOLVED' ? 'default' : s === 'REJECTED' ? 'outline' : 'dark'}
              disabled={pending}
              onClick={() => move(s)}
              className={s === 'REJECTED' ? 'text-danger' : undefined}
            >
              {actionLabel(claim.status, s)}
            </Button>
          ))}
          {note !== (claim.resolutionNote ?? '') ? (
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => move(claim.status)}>
              Save note
            </Button>
          ) : null}
          {pending ? <Loader2 className="size-4 animate-spin" /> : null}
          {claim.reviewedAt ? (
            <span className="ml-auto text-xs text-muted">
              {CLAIM_STATUS_LABEL[claim.status]} · {claim.reviewedBy ?? 'admin'}, {fmt.format(new Date(claim.reviewedAt))}
            </span>
          ) : null}
        </div>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
      </div>
    </article>
  );
}
