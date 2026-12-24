import { EyeOff } from 'lucide-react';
import type { StoredFile } from '@/components/complaints/complaint-details';
import { CollapsibleCard } from '@/components/complaints/collapsible-card';
import { PhotoGallery } from '@/components/complaints/photo-gallery';
import type { ComplaintDetail } from '@/lib/complaints/internal';
import { PERMISSION_LABEL, type OpsDuty } from '@/lib/auth/permissions';
import { complaintStamp, PRIORITY_LABEL, RECOMMENDATION_LABEL, TASK_LABEL } from '@/lib/complaints/shared';
import { formatINR } from '@/lib/money';

/*
 * Staff only. These live beside the staff route on purpose, so nothing under /dealer can import an inspection card.
 */

const INTERNAL_PILL = (
  <span className="inline-flex items-center gap-1.5 rounded-full border border-line-strong px-2.5 py-1 font-sans text-[11px] leading-none font-semibold tracking-normal text-ink-2">
    <EyeOff className="size-3.5" aria-hidden /> Internal only · Hidden from dealer
  </span>
);

/**
 * A card the dealer never sees, and that says so. With a `summary` it folds on phones (the pill stays in its header). `pill={false}` for
 * the accept step, which the dealer does see the result of.
 */
export function InternalCard({ title, summary, pill = true, children }: { title: string; summary?: React.ReactNode; pill?: boolean; children: React.ReactNode }) {
  if (summary) {
    return (
      <CollapsibleCard title={title} tag={INTERNAL_PILL} summary={summary}>
        {children}
      </CollapsibleCard>
    );
  }
  return (
    <section aria-label={title} className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold tracking-[-0.02em]">{title}</h2>
        {pill ? INTERNAL_PILL : null}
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
          {inspection.inspector_name ?? 'Assessed by staff'}, {complaintStamp(inspection.created_at)}
        </p>
      </div>
      <Facts
        rows={[
          ['Priority', PRIORITY_LABEL[inspection.priority]],
          ['Estimated cost', inspection.estimated_cost !== null ? formatINR(inspection.estimated_cost) : null],
        ]}
      />
      {inspection.notes ? <p className="text-sm leading-relaxed break-words whitespace-pre-line">{inspection.notes}</p> : null}
      {photos.length ? <PhotoGallery key={photos.map((p) => p.path).join('|')} urls={photos.map((p) => p.url)} alt="assessment photo" /> : null}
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

const TASK_STATUS: Record<ComplaintDetail['tasks'][number]['status'], string> = { OPEN: 'Open', DONE: 'Completed', CANCELLED: 'Cancelled' };

export function OfficeSummary({ office, tasks }: { office: NonNullable<ComplaintDetail['office']>; tasks: ComplaintDetail['tasks'] }) {
  return (
    <>
      <Facts
        rows={[
          ['Decided', `${office.decided_by_name ? `${office.decided_by_name}, ` : ''}${complaintStamp(office.decided_at)}`],
          ['Priority', PRIORITY_LABEL[office.priority]],
          ['Approved cost', office.approved_cost !== null ? formatINR(office.approved_cost) : null],
          ['Credit note', office.credit_required ? 'Needed' : 'Not needed'],
        ]}
      />
      {office.office_note ? <p className="text-sm leading-relaxed break-words whitespace-pre-line">{office.office_note}</p> : null}
      {tasks.length ? (
        <div>
          <h3 className="text-xs font-semibold text-muted">Operations tasks</h3>
          <ul className="mt-1.5 divide-y divide-line rounded-field border border-line">
            {tasks.map((t) => (
              <li key={t.duty + t.kind} className="flex items-baseline justify-between gap-3 px-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="font-semibold">{PERMISSION_LABEL[t.duty as OpsDuty]?.label ?? t.duty}</span>
                  <span className="text-ink-2"> · {TASK_LABEL[t.kind] ?? t.kind}</span>
                </span>
                <span className="shrink-0 text-xs text-muted">{t.role === 'VIEW' && t.status === 'OPEN' ? 'For information' : TASK_STATUS[t.status]}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}
