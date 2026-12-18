import type { Metadata } from 'next';
import { ChevronRight, ClipboardCheck, QrCode } from 'lucide-react';
import Link from '@/components/app-link';
import { DueBadge } from '@/components/ops/due-badge';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { requireRole } from '@/lib/auth/session';
import type { OpsDuty } from '@/lib/auth/permissions';
import { ComplaintFlags } from '@/components/complaints/complaint-flags';
import { complaintAgo, complaintStamp, ticketLabel } from '@/lib/complaints/shared';
import { queuesFor, type Queue } from '@/lib/ops/queues';
import { listReturns } from '@/lib/ops/returns';
import { taskTitle } from '@/lib/ops/task-text';
import { listOpsTasks, type OpsTask } from '@/lib/ops/tasks';
import { BUCKET_LABEL, type PendingReturn, type TriagedReturn } from '@/lib/ops/triage';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Jobs' };
export const dynamic = 'force-dynamic';

/** How each duty's tasks are split on its board. A kind no section names lands in the last one. */
const SECTIONS: Partial<Record<OpsDuty, { title: string; kinds: string[] }[]>> = {
  ops_dispatch: [
    { title: 'Pickups', kinds: ['PICKUP'] },
    { title: 'Replacements and spare parts to deliver', kinds: ['REPLACEMENT_DELIVERY', 'SPARE_DELIVERY'] },
    { title: 'Repair jobs, for vehicle planning', kinds: ['COORDINATE'] },
  ],
  ops_service: [
    { title: 'Repair & Service', kinds: ['REPAIR'] },
    { title: 'Technical Guidance', kinds: ['GUIDANCE'] },
    { title: 'Spare parts to identify', kinds: ['PART_ID'] },
  ],
  ops_accounts: [{ title: 'Credit notes to record', kinds: ['ACCOUNTS'] }],
};

type Row = { key: string; href: string; title: string; who: string; meta: React.ReactNode; flags?: React.ReactNode };

function taskRow(t: OpsTask): Row {
  return {
    key: t.id,
    href: `/ops/jobs/${t.id}`,
    title: taskTitle(t.kind, t.duty),
    who: [t.firm, t.item].filter(Boolean).join(' · '),
    meta: (
      <>
        <span translate="no">{ticketLabel(t.token_no)}</span> · {complaintAgo(t.created_at)}
        {t.kind === 'PICKUP' && !t.vehicle_no ? ' · No vehicle yet' : ''}
        {t.vehicle_no ? ` · ${t.vehicle_no}` : ''}
      </>
    ),
    flags: <ComplaintFlags className="mt-1.5" priority={t.priority} />,
  };
}

function pendingRow(r: PendingReturn, now: number): Row {
  return {
    key: r.complaint_id,
    href: `/ops/returns/${r.complaint_id}`,
    title: [r.firm, r.item].filter(Boolean).join(' · '),
    who: r.recommended_bucket ? `Recommended: ${BUCKET_LABEL[r.recommended_bucket].label}` : 'Not checked in yet',
    meta: (
      <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span translate="no">{ticketLabel(r.token_no)}</span>
        <DueBadge dueAt={r.due_at} now={now} />
      </span>
    ),
  };
}

function historyRow(r: TriagedReturn): Row {
  return {
    key: r.complaint_id,
    href: `/ops/returns/${r.complaint_id}`,
    title: [r.firm, r.item].filter(Boolean).join(' · '),
    who: BUCKET_LABEL[r.confirmed_bucket].label,
    meta: (
      <>
        <span translate="no">{ticketLabel(r.token_no)}</span> · {complaintStamp(r.confirmed_at)}
      </>
    ),
  };
}

type Section = { title: string; rows: Row[] };

async function sectionsFor(queue: Queue): Promise<Section[]> {
  if (queue.key === 'pickup') return [];
  const now = Date.now();
  if (queue.key === 'ops_receiving') {
    const { pending } = await listReturns();
    return [
      { title: 'To check in', rows: pending.filter((r) => !r.recommended_bucket).map((r) => pendingRow(r, now)) },
      { title: 'With the warehouse manager', rows: pending.filter((r) => r.recommended_bucket).map((r) => pendingRow(r, now)) },
    ];
  }
  if (queue.key === 'ops_warehouse') {
    const [{ pending, history }, tasks] = await Promise.all([listReturns(), listOpsTasks('ops_warehouse')]);
    return [
      { title: 'To confirm', rows: pending.filter((r) => r.recommended_bucket).map((r) => pendingRow(r, now)) },
      { title: 'Picked up, not checked in yet', rows: pending.filter((r) => !r.recommended_bucket).map((r) => pendingRow(r, now)) },
      { title: 'On their way', rows: tasks.filter((t) => t.kind === 'COORDINATE' && t.complaint_status === 'APPROVED').map(taskRow) },
      { title: 'Recently confirmed', rows: history.map(historyRow) },
    ];
  }
  const tasks = await listOpsTasks(queue.key);
  const defs = SECTIONS[queue.key] ?? [];
  const known = new Set(defs.flatMap((d) => d.kinds));
  return defs.map((d, i) => ({
    title: d.title,
    rows: tasks.filter((t) => d.kinds.includes(t.kind) || (i === defs.length - 1 && !known.has(t.kind))).map(taskRow),
  }));
}

/**
 * One duty's board at a time, chosen by `?duty=`. Only the person's own queues can be chosen; anything else falls back to their
 * first duty (or pickups, for a driver). A Production or Support login has no queue at all.
 */
export default async function OpsJobsPage({ searchParams }: { searchParams: Promise<{ duty?: string }> }) {
  const [profile, { duty }] = await Promise.all([requireRole(['super_admin', 'ops_staff']), searchParams]);
  const queues = queuesFor(profile);
  const queue = queues.find((q) => q.slug === duty) ?? queues.find((q) => q.key !== 'pickup') ?? queues[0];
  const sections = queue ? (await sectionsFor(queue)).filter((s) => s.rows.length) : [];

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 pb-24 lg:pb-10">
      <h1 className="page-title">Jobs</h1>
      {queues.length > 1 ? (
        <nav aria-label="Queues">
          <ul className="flex flex-wrap gap-2">
            {queues.map((q) => {
              const on = q.key === queue?.key;
              return (
                <li key={q.key}>
                  <Link
                    href={`/ops/jobs?duty=${q.slug}`}
                    aria-current={on ? 'page' : undefined}
                    className={cn(
                      'press-sm inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium transition-colors',
                      on ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink hover:bg-tint',
                    )}
                  >
                    {q.title}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      ) : null}
      {sections.length ? (
        sections.map((s) => (
          <section key={s.title} className="flex flex-col gap-2.5">
            <h2 className="flex items-baseline gap-2 text-sm font-semibold text-ink">
              {s.title}
              <span className="font-normal text-muted tabular-nums">{s.rows.length}</span>
            </h2>
            <ul className="divide-y divide-line/80 overflow-hidden rounded-panel border border-line bg-surface shadow-sm">
              {s.rows.map((r) => (
                <li key={r.key}>
                  <Link href={r.href} className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors hover:bg-tint/55 focus-visible:-outline-offset-2 sm:px-5">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-medium break-words text-ink">{r.title}</span>
                      <span className="block text-[13px] break-words text-ink-2">{r.who}</span>
                      <span className="block text-xs break-words text-muted tabular-nums">{r.meta}</span>
                      {r.flags}
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))
      ) : (
        <EmptyState
          as="section"
          icon={queue?.key === 'pickup' ? <QrCode /> : <ClipboardCheck />}
          title={queue?.emptyTitle ?? 'No jobs for your account'}
          actions={
            queue?.key === 'pickup' ? (
              <Link href="/pickup" className={buttonVariants()}>
                Scan pickup QR
              </Link>
            ) : undefined
          }
        >
          {queue?.emptyText ?? 'If you should be receiving jobs here, ask the owner.'}
        </EmptyState>
      )}
    </div>
  );
}
