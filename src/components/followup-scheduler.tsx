'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarPlus, Check, Loader2, X } from 'lucide-react';
import { scheduleFollowup, updateFollowupStatus } from '@/app/(internal)/customers/actions';
import { showFlash } from '@/components/flash';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { FollowupFields, followupPayload, newFollowupDraft, useFollowupDraft } from '@/components/followup-fields';
import { runSafeAction } from '@/lib/net-action';
import { formatDueBadge, todayIstDate, type FollowupRow } from '@/lib/followups-shared';
import { cn } from '@/lib/utils';

export function FollowupScheduler({ customerId, visitId = null }: { customerId: string; visitId?: string | null }) {
  const router = useRouter();
  const { draft, setDraft, patch } = useFollowupDraft(newFollowupDraft);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await runSafeAction(() => scheduleFollowup({ customerId, visitId, ...followupPayload(draft) }));
      if (!res.ok) return setError(res.error);
      setDraft(newFollowupDraft());
      showFlash('Follow-up scheduled');
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 border-t border-line pt-4">
      <FollowupFields draft={draft} patch={patch} />
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" disabled={pending} className="sm:self-start">
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : <CalendarPlus aria-hidden />}
        Schedule follow-up
      </Button>
    </form>
  );
}

export function CustomerFollowupsPanel({
  customerId,
  visitId,
  items,
  viewerId,
}: {
  customerId: string;
  visitId?: string | null;
  items: FollowupRow[];
  viewerId: string;
}) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const today = todayIstDate();

  function act(id: string, status: 'DONE' | 'DISMISSED') {
    setBusyId(id);
    setError(null);
    start(async () => {
      const res = await runSafeAction(() => updateFollowupStatus(id, status));
      if (!res.ok) setError(res.error);
      else router.refresh();
      setBusyId(null);
    });
  }

  return (
    <section id="followups" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 sm:p-6">
      <div>
        <h2 className="text-[22px] leading-tight font-semibold tracking-[-0.01em] text-ink">Follow-ups</h2>
        <p className="mt-1 text-sm text-muted">Due follow-ups are counted on Home.</p>
      </div>

      {error ? <Alert tone="error">{error}</Alert> : null}

      {items.length ? (
        <ul className="divide-y divide-line border-t border-line">
          {items.map((item) => {
            const badge = formatDueBadge(item.dueDate, today);
            const open = item.status === 'OPEN';
            return (
              <li key={item.id} className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 sm:flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums',
                        !open
                          ? 'bg-tint text-muted line-through'
                          : badge.overdue
                            ? 'bg-danger/10 text-danger'
                            : badge.isToday
                              ? 'bg-gold-soft text-gold-ink'
                              : 'bg-tint text-ink-2',
                      )}
                    >
                      {open ? badge.label : item.status === 'DONE' ? 'Completed' : 'Dismissed'}
                    </span>
                    {item.assignedToName && item.assignedToId !== viewerId ? (
                      <span className="text-[13px] text-muted">For {item.assignedToName}</span>
                    ) : null}
                  </div>
                  {item.note ? <p className={cn('mt-1 text-[15px] break-words', open ? 'text-ink' : 'text-muted')}>{item.note}</p> : null}
                </div>
                {open ? (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      className="max-sm:flex-1"
                      disabled={pending && busyId === item.id}
                      onClick={() => act(item.id, 'DONE')}
                    >
                      {pending && busyId === item.id ? <Loader2 className="animate-spin" /> : <Check aria-hidden />} Mark complete
                    </Button>
                    <button
                      type="button"
                      disabled={pending && busyId === item.id}
                      onClick={() => act(item.id, 'DISMISSED')}
                      aria-label="Dismiss follow-up"
                      className="press-sm flex size-11 items-center justify-center rounded-full text-muted hover:bg-tint hover:text-ink disabled:opacity-50"
                    >
                      <X className="size-4" aria-hidden />
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      <FollowupScheduler customerId={customerId} visitId={visitId} />
    </section>
  );
}
