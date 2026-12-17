import { EyeOff } from 'lucide-react';
import type { StoredFile } from '@/components/complaints/complaint-details';
import { PhotoGallery } from '@/components/complaints/photo-gallery';
import type { ComplaintDetail } from '@/lib/complaints/internal';
import { PERMISSION_LABEL, type OpsDuty } from '@/lib/auth/permissions';
import { complaintStamp, PRIORITY_LABEL, RECOMMENDATION_LABEL, SERVICE_LOCATION_LABEL } from '@/lib/complaints/shared';
import { formatINR } from '@/lib/money';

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
      <Facts
        rows={[
          ['Priority', PRIORITY_LABEL[inspection.priority]],
          ['Service location', inspection.service_location ? SERVICE_LOCATION_LABEL[inspection.service_location] : null],
          ['Estimated cost', inspection.estimated_cost !== null ? formatINR(inspection.estimated_cost) : null],
        ]}
      />
      {inspection.notes ? <p className="text-sm leading-relaxed break-words whitespace-pre-line">{inspection.notes}</p> : null}
      {photos.length ? <PhotoGallery key={photos.map((p) => p.path).join('|')} urls={photos.map((p) => p.url)} alt="inspection photo" /> : null}
    </>
  );
}

function Facts({ rows }: { rows: [string, string | null][] }) {
  const shown = rows.filter((r): r is [string, string] => Boolean(r[1]));
  if (!shown.length) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
      {shown.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="min-w-0 font-semibold break-words tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

const TASK_LABEL: Record<string, string> = {
  PICKUP: 'Pick up',
  REPLACEMENT_DELIVERY: 'Deliver the replacement',
  SPARE_DELIVERY: 'Deliver the spare part',
  PART_ID: 'Identify the part',
  REPAIR: 'Repair or service',
  GUIDANCE: 'Technical guidance',
  COORDINATE: 'Coordination only',
  RECEIVE: 'Check in the return',
  TRIAGE: 'Confirm the return',
  ACCOUNTS: 'Credit note',
};
const TASK_STATUS: Record<ComplaintDetail['tasks'][number]['status'], string> = { OPEN: 'Open', DONE: 'Done', CANCELLED: 'Cancelled' };

export function OfficeSummary({ office, tasks }: { office: NonNullable<ComplaintDetail['office']>; tasks: ComplaintDetail['tasks'] }) {
  return (
    <>
      <Facts
        rows={[
          ['Decided', `${office.decided_by_name ? `${office.decided_by_name}, ` : ''}${complaintStamp(office.decided_at)}`],
          ['Priority', PRIORITY_LABEL[office.priority]],
          ['Service location', office.service_location ? SERVICE_LOCATION_LABEL[office.service_location] : null],
          ['Approved cost', office.approved_cost !== null ? formatINR(office.approved_cost) : null],
          ['Credit note', office.credit_required ? 'Needed' : 'Not needed'],
        ]}
      />
      {office.office_note ? <p className="text-sm leading-relaxed break-words whitespace-pre-line">{office.office_note}</p> : null}
      {tasks.length ? (
        <div>
          <h3 className="text-xs font-semibold text-muted">Team tasks</h3>
          <ul className="mt-1.5 divide-y divide-line rounded-field border border-line">
            {tasks.map((t) => (
              <li key={t.duty + t.kind} className="flex items-baseline justify-between gap-3 px-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="font-semibold">{PERMISSION_LABEL[t.duty as OpsDuty]?.label ?? t.duty}</span>
                  <span className="text-ink-2"> · {TASK_LABEL[t.kind] ?? t.kind}</span>
                </span>
                <span className="shrink-0 text-xs text-muted">{t.role === 'VIEW' && t.status === 'OPEN' ? 'Watching' : TASK_STATUS[t.status]}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}
