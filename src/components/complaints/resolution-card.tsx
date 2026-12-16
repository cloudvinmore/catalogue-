import { PhotoGallery } from '@/components/complaints/photo-gallery';
import { StatusPill } from '@/components/complaints/status-pill';
import type { StoredFile } from '@/components/complaints/complaint-details';
import { complaintStamp, DECISION_LABEL, needsPickup, type ComplaintDecision, type ComplaintStatus } from '@/lib/complaints/shared';

/** The office's answer: the outcome and the message the dealer reads, plus who collected what once it has been picked up. */
export function ResolutionCard({
  status,
  decision,
  message,
  messageLabel,
  terms,
  driver,
  vehicle,
  pickedUpAt,
  collector,
  pickupPhoto,
}: {
  status: ComplaintStatus;
  decision: ComplaintDecision | null;
  message: string | null;
  messageLabel: string;
  /** "On site · Paid" for a repair or a spare part. */
  terms?: string | null;
  driver?: string | null;
  vehicle?: string | null;
  pickedUpAt: string | null;
  collector: string | null;
  pickupPhoto: StoredFile | null;
}) {
  const rejected = status === 'REJECTED' || (status === 'CLOSED' && !decision);
  if (!decision && !rejected) return null;
  return (
    <section aria-labelledby="cmp-resolution" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="cmp-resolution" className="font-display text-xl font-bold tracking-[-0.02em]">
          Resolution
        </h2>
        <StatusPill status={rejected ? 'REJECTED' : 'APPROVED'} className="px-3 py-1.5 text-[13px]">
          {decision ? DECISION_LABEL[decision] : 'Not approved'}
        </StatusPill>
      </div>
      {terms ? <p className="text-sm font-semibold">{terms}</p> : null}
      {driver && vehicle ? (
        <dl className="grid grid-cols-2 gap-3 rounded-field border border-line p-3.5">
          <div className="min-w-0">
            <dt className="text-xs font-semibold text-muted">Driver</dt>
            <dd className="mt-0.5 text-[15px] font-semibold break-words">{driver}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs font-semibold text-muted">Vehicle number</dt>
            <dd className="mt-0.5 text-[15px] font-semibold break-words tabular-nums" translate="no">
              {vehicle}
            </dd>
          </div>
        </dl>
      ) : null}
      {message ? (
        <div className="rounded-field bg-tint p-3.5">
          <p className="text-xs font-semibold text-muted">{messageLabel}</p>
          <p className="mt-1 text-sm break-words whitespace-pre-line">{message}</p>
        </div>
      ) : null}
      {pickedUpAt && needsPickup(decision) ? (
        <p className="text-sm text-ink-2">
          {collector ? `${collector} collected it` : 'Collected'} on {complaintStamp(pickedUpAt)}.
        </p>
      ) : null}
      {pickupPhoto ? <PhotoGallery key={pickupPhoto.path} urls={[pickupPhoto.url]} alt="pickup photo" /> : null}
    </section>
  );
}
