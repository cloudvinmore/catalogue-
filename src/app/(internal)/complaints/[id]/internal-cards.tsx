import { EyeOff } from 'lucide-react';
import type { StoredFile } from '@/components/complaints/complaint-details';
import { PhotoGallery } from '@/components/complaints/photo-gallery';
import type { ComplaintDetail } from '@/lib/complaints/internal';
import { complaintStamp, RECOMMENDATION_LABEL } from '@/lib/complaints/shared';

/*
 * Staff only. These live beside the staff route on purpose, so nothing under /dealer can import an inspection card.
 */

/** A card the dealer never sees, and that says so. */
export function InternalCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-xl font-bold tracking-[-0.02em]">{title}</h2>
        <p className="inline-flex items-center gap-1.5 rounded-full border border-line-strong px-2.5 py-1 text-[11px] leading-none font-semibold text-ink-2">
          <EyeOff className="size-3.5" aria-hidden /> Internal only · Hidden from dealer
        </p>
      </div>
      {children}
    </section>
  );
}

export function InspectionSummary({ inspection, photos }: { inspection: NonNullable<ComplaintDetail['inspection']>; photos: StoredFile[] }) {
  return (
    <>
      <div className="rounded-field bg-tint p-3.5">
        <p className="text-xs font-semibold text-muted">Recommendation</p>
        <p className="mt-0.5 text-[15px] font-semibold">{RECOMMENDATION_LABEL[inspection.recommendation]}</p>
        <p className="mt-1 text-xs text-muted">
          {inspection.inspector_name ?? 'Inspector'}, {complaintStamp(inspection.created_at)}
        </p>
      </div>
      {inspection.notes ? <p className="text-sm leading-relaxed break-words whitespace-pre-line">{inspection.notes}</p> : null}
      {photos.length ? <PhotoGallery key={photos.map((p) => p.path).join('|')} urls={photos.map((p) => p.url)} alt="inspection photo" /> : null}
    </>
  );
}
