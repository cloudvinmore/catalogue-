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
  pickedUpAt,
  collector,
  pickupPhoto,
}: {
  status: ComplaintStatus;
  decision: ComplaintDecision | null;
  message: string | null;
  messageLabel: string;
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
