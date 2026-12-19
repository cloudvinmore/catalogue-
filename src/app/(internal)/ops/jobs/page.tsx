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
import { istDay, istDayStart } from '@/lib/ist-date';
import { queuesFor, type Queue } from '@/lib/ops/queues';
import { listReturns } from '@/lib/ops/returns';
import { taskTitle } from '@/lib/ops/task-text';
import { countDoneOpsTasks, listDoneOpsTasks, listOpsTasks, type OpsTask } from '@/lib/ops/tasks';
import { BUCKET_LABEL, isOverdue, type PendingReturn, type TriagedReturn } from '@/lib/ops/triage';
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

const RANGES = ['today', 'week', 'all'] as const;
type Range = (typeof RANGES)[number];
const RANGE_LABEL: Record<Range, string> = { today: 'Today', week: 'Last 7 days', all: 'All' };
const WEEK_MS = 7 * 86_400_000;
const DONE_LIMIT = 25;

type Row = { key: string; href: string; title: string; who: string; meta: React.ReactNode; flags?: React.ReactNode; high?: boolean; /** When it was created, picked up or finished: what the range filters on. */ at: string | null; late?: boolean };
type Section = { title: string; rows: Row[]; /** False for rows that only watch (not counted as open work). */ counts?: boolean };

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
    high: t.priority === 'HIGH',
    at: t.created_at,
  };
}

function doneTaskRow(t: OpsTask): Row {
  return {
    ...taskRow(t),
    meta: (
      <>
        <span translate="no">{ticketLabel(t.token_no)}</span> · Done {t.done_at ? complaintStamp(t.done_at) : ''}
        {t.done_by_name ? ` · ${t.done_by_name}` : ''}
      </>
    ),
    flags: null,
    high: false,
    at: t.done_at,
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
    at: r.picked_up_at,
    late: isOverdue(r.due_at, now),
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
    at: r.confirmed_at,
  };
}

/** Every open section of a queue, unfiltered (the page narrows them by range). */
async function openSections(queue: Queue, now: number): Promise<{ sections: Section[]; history: TriagedReturn[] }> {
  if (queue.key === 'pickup') return { sections: [], history: [] };
  if (queue.key === 'ops_receiving') {
    const { pending, history } = await listReturns();
    return {
      sections: [
        { title: 'To check in', rows: pending.filter((r) => !r.recommended_bucket).map((r) => pendingRow(r, now)) },
        { title: 'With the warehouse manager', rows: pending.filter((r) => r.recommended_bucket).map((r) => pendingRow(r, now)), counts: false },
      ],
      history,
    };
  }
  if (queue.key === 'ops_warehouse') {
    const [{ pending, history }, tasks] = await Promise.all([listReturns(), listOpsTasks('ops_warehouse')]);
    return {
      sections: [
        { title: 'To confirm', rows: pending.filter((r) => r.recommended_bucket).map((r) => pendingRow(r, now)) },
        { title: 'Picked up, not checked in yet', rows: pending.filter((r) => !r.recommended_bucket).map((r) => pendingRow(r, now)) },
        { title: 'On their way', rows: tasks.filter((t) => t.kind === 'COORDINATE' && t.complaint_status === 'APPROVED').map(taskRow), counts: false },
      ],
      history,
    };
  }
  const tasks = await listOpsTasks(queue.key);
  const defs = SECTIONS[queue.key] ?? [];
  const known = new Set(defs.flatMap((d) => d.kinds));
  return {
    sections: defs.map((d, i) => ({
      title: d.title,
      rows: tasks.filter((t) => d.kinds.includes(t.kind) || (i === defs.length - 1 && !known.has(t.kind))).map(taskRow),
      counts: !(queue.key === 'ops_dispatch' && d.kinds.includes('COORDINATE')),
    })),
    history: [],
  };
}

const pick = <T extends string>(allowed: readonly T[], raw: string | undefined): T | null => allowed.find((a) => a === raw) ?? null;

/**
 * One duty's board at a time, chosen by `?duty=`. Open jobs show EVERYTHING by default (`range=all`), so a job left from
 * yesterday is never hidden; Today / Last 7 days narrow it on purpose. Completed defaults to today. Only the person's own queues
 * can be chosen; anything else falls back to their first duty (or pickups, for a driver).
 */
export default async function OpsJobsPage({ searchParams }: { searchParams: Promise<{ duty?: string; range?: string; show?: string }> }) {
  const [profile, params] = await Promise.all([requireRole(['super_admin', 'ops_staff']), searchParams]);
  const queues = queuesFor(profile);
  const queue = queues.find((q) => q.slug === params.duty) ?? queues.find((q) => q.key !== 'pickup') ?? queues[0];
  const show = pick(['open', 'done'] as const, params.show) ?? 'open';
  const range = pick(RANGES, params.range) ?? (show === 'done' ? 'today' : 'all');

  const now = Date.now();
  const todayStart = istDayStart(istDay());
  const sinceFor = (r: Range) => (r === 'today' ? todayStart : new Date(now - WEEK_MS).toISOString()); // 'all' of finished work = the last 7 days
  const inRange = (row: Row) => range === 'all' || row.late || (row.at !== null && row.at >= sinceFor(range));

  const href = (next: { show?: string; range?: string | null }) => {
    const q = new URLSearchParams();
    if (queue) q.set('duty', queue.slug);
    const s = next.show ?? show;
    if (s === 'done') q.set('show', 'done');
    if (next.range) q.set('range', next.range);
    return `/ops/jobs?${q.toString()}`;
  };

  let sections: Section[] = [];
  let strip: { openToday: number; openAll: number; doneToday: number | null } | null = null;
  let note: string | null = null;
  let failed = false;
  if (queue && queue.key !== 'pickup') {
    const { sections: all, history } = await openSections(queue, now);
    const counted = all.filter((s) => s.counts !== false).flatMap((s) => s.rows);
    const returnsQueue = queue.key === 'ops_receiving' || queue.key === 'ops_warehouse';
    const doneToday = returnsQueue ? history.filter((h) => h.confirmed_at >= todayStart).length : await countDoneOpsTasks(todayStart, queue.key);
    strip = { openToday: counted.filter((r) => r.at !== null && r.at >= todayStart).length, openAll: counted.length, doneToday };
    if (show === 'open') {
      sections = all.map((s) => ({ ...s, rows: s.rows.filter(inRange) }));
    } else if (returnsQueue) {
      const rows = history.filter((h) => h.confirmed_at >= sinceFor(range)).map(historyRow);
      sections = [{ title: 'Completed', rows }];
      note = 'Shows the last 20 confirmed returns.';
    } else {
      const done = await listDoneOpsTasks(sinceFor(range), queue.key, DONE_LIMIT);
      failed = !done.ok;
      sections = [{ title: 'Completed', rows: done.tasks.map(doneTaskRow) }];
      if (done.tasks.length >= DONE_LIMIT) note = `Showing the last ${DONE_LIMIT} finished jobs.`;
    }
    sections = sections.filter((s) => s.rows.length);
  }

  const pill = (on: boolean) =>
    cn('press-sm inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium transition-colors', on ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink hover:bg-tint');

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
                  <Link href={`/ops/jobs?duty=${q.slug}`} aria-current={on ? 'page' : undefined} className={pill(on)}>
                    {q.title}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      ) : null}

      {queue && queue.key !== 'pickup' ? (
        <>
          {strip ? (
            <dl className="grid grid-cols-3 gap-2 rounded-card border border-line bg-surface p-3 text-center shadow-contact">
              {(
                [
                  ['Open today', strip.openToday],
                  ['Open in all', strip.openAll],
                  ['Done today', strip.doneToday],
                ] as const
              ).map(([label, n]) => (
                <div key={label} className="min-w-0">
                  <dd className="font-display text-2xl leading-none font-semibold tabular-nums">{n ?? '–'}</dd>
                  <dt className="mt-1 text-xs text-muted">{label}</dt>
                </div>
              ))}
            </dl>
          ) : null}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <nav aria-label="Open or completed">
              <ul className="flex gap-2">
                <li>
                  <Link href={href({ show: 'open' })} aria-current={show === 'open' ? 'page' : undefined} className={pill(show === 'open')}>
                    Open
                  </Link>
                </li>
                <li>
                  <Link href={href({ show: 'done' })} aria-current={show === 'done' ? 'page' : undefined} className={pill(show === 'done')}>
                    Completed
                  </Link>
                </li>
              </ul>
            </nav>
            <nav aria-label="Period">
              <ul className="flex flex-wrap gap-2">
                {RANGES.map((r) => (
                  <li key={r}>
                    <Link href={href({ range: r })} aria-current={range === r ? 'page' : undefined} className={pill(range === r)}>
                      {RANGE_LABEL[r]}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
        </>
      ) : null}

      {failed ? (
        <p role="alert" className="rounded-field bg-tint p-3.5 text-sm text-ink-2">
          Finished jobs could not be loaded.
        </p>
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
                  <Link href={r.href} className={cn('flex min-h-16 items-center gap-3 px-4 py-3 transition-colors hover:bg-tint/55 focus-visible:-outline-offset-2 sm:px-5', r.high && 'border-l-4 border-l-danger pl-3 sm:pl-4')}>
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
      ) : failed ? null : (
        <EmptyState
          as="section"
          icon={queue?.key === 'pickup' ? <QrCode /> : <ClipboardCheck />}
          title={show === 'done' && queue?.key !== 'pickup' ? 'Nothing finished in this period' : (queue?.emptyTitle ?? 'No jobs for your account')}
          actions={
            queue?.key === 'pickup' ? (
              <Link href="/pickup" className={buttonVariants()}>
                Scan pickup QR
              </Link>
            ) : undefined
          }
        >
          {show === 'done' && queue?.key !== 'pickup' ? 'Try Last 7 days.' : (queue?.emptyText ?? 'If you should be receiving jobs here, ask the owner.')}
        </EmptyState>
      )}
      {note ? <p className="text-xs text-muted">{note}</p> : null}
    </div>
  );
}
