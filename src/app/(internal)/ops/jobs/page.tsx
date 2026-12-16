import type { Metadata } from 'next';
import { ClipboardCheck, QrCode } from 'lucide-react';
import Link from '@/components/app-link';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { requireRole } from '@/lib/auth/session';
import { queuesFor } from '@/lib/ops/queues';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Jobs' };

/**
 * One queue at a time, chosen by `?duty=`. Only the person's own queues can be chosen; anything else falls back to their first
 * duty (or pickups, for a driver).
 */
export default async function OpsJobsPage({ searchParams }: { searchParams: Promise<{ duty?: string }> }) {
  const [profile, { duty }] = await Promise.all([requireRole(['super_admin', 'ops_staff']), searchParams]);
  const queues = queuesFor(profile.permissions);
  const queue = queues.find((q) => q.slug === duty) ?? queues[1] ?? queues[0];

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
    </div>
  );
}
