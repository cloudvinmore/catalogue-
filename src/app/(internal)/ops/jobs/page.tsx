import type { Metadata } from 'next';
import { ChevronRight, ClipboardCheck, QrCode } from 'lucide-react';
import Link from '@/components/app-link';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { requireRole } from '@/lib/auth/session';
import { complaintAgo } from '@/lib/complaints/shared';
import { queuesFor } from '@/lib/ops/queues';
import { taskTitle } from '@/lib/ops/task-text';
import { listOpsTasks } from '@/lib/ops/tasks';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Jobs' };
export const dynamic = 'force-dynamic';

/**
 * One queue at a time, chosen by `?duty=`. Only the person's own queues can be chosen; anything else falls back to their first
 * duty (or pickups, for a driver).
 */
export default async function OpsJobsPage({ searchParams }: { searchParams: Promise<{ duty?: string }> }) {
  const [profile, { duty }] = await Promise.all([requireRole(['super_admin', 'ops_staff']), searchParams]);
  const queues = queuesFor(profile.permissions);
  const queue = queues.find((q) => q.slug === duty) ?? queues[1] ?? queues[0];
  const tasks = queue.key === 'pickup' ? [] : await listOpsTasks(queue.key);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 pb-24 lg:pb-10">
      <h1 className="page-title">Jobs</h1>
      {queues.length > 1 ? (
        <nav aria-label="Queues">
          <ul className="flex flex-wrap gap-2">
            {queues.map((q) => {
              const on = q.key === queue.key;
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
      {tasks.length ? (
        <ul className="divide-y divide-line/80 overflow-hidden rounded-panel border border-line bg-surface shadow-sm">
          {tasks.map((t) => (
            <li key={t.id}>
              <Link href={`/ops/jobs/${t.id}`} className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors hover:bg-tint/55 focus-visible:-outline-offset-2 sm:px-5">
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-medium break-words text-ink">{taskTitle(t.kind, t.duty)}</span>
                  <span className="block truncate text-[13px] text-ink-2">
                    {t.firm}
                    {t.item ? ` · ${t.item}` : ''}
                  </span>
                  <span className="block text-xs text-muted tabular-nums">
                    <span translate="no">{t.token_no}</span> · {complaintAgo(t.created_at)}
                    {t.role === 'VIEW' ? ' · For coordination' : ''}
                    {t.vehicle_no ? ` · ${t.vehicle_no}` : ''}
                  </span>
                </span>
                {t.priority === 'HIGH' ? <span className="shrink-0 rounded-full border border-danger/30 px-2.5 py-1 text-[11px] leading-none font-semibold text-danger">High priority</span> : null}
                <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
      <EmptyState
        as="section"
        icon={queue.key === 'pickup' ? <QrCode /> : <ClipboardCheck />}
        title={queue.emptyTitle}
        actions={
          queue.key === 'pickup' ? (
            <Link href="/pickup" className={buttonVariants()}>
              Scan pickup QR
            </Link>
          ) : undefined
        }
      >
        {queue.emptyText}
      </EmptyState>
      )}
    </div>
  );
}
