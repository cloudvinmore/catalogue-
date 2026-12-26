'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Loader2, Plus } from 'lucide-react';
import { scheduleFollowup, updateFollowupStatus } from '@/app/(internal)/customers/actions';
import { RescheduleDialog } from '@/app/(internal)/customers/followups-tab';
import { showFlash } from '@/components/flash';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { FollowupFields, followupPayload, newFollowupDraft, useFollowupDraft } from '@/components/followup-fields';
import { runSafeAction } from '@/lib/net-action';
import { formatDueBadge, todayIstDate, type FollowupRow } from '@/lib/followups-shared';
import { cn } from '@/lib/utils';

/** Add follow-up, in the same window as Reschedule. Mounted only while open, so it always starts empty. */
function FollowupScheduler({ customerId, visitId = null, onClose }: { customerId: string; visitId?: string | null; onClose: () => void }) {
  const formId = useId();
  const router = useRouter();
  const { draft, patch } = useFollowupDraft(newFollowupDraft);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await runSafeAction(() => scheduleFollowup({ customerId, visitId, ...followupPayload(draft) }));
      if (!res.ok) return setError(res.error);
      showFlash('Follow-up added');
      onClose();
      router.refresh();
    });
  }

  return (
    <FloatingDialog
      open
      onClose={onClose}
      title="Add follow-up"
      busy={pending}
      focusSelector={null}
      footer={
        <DialogActions>
          <Button type="button" variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Add follow-up
          </Button>
        </DialogActions>
      }
    >
      <form id={formId} onSubmit={submit} className="flex flex-col gap-4">
        <FollowupFields draft={draft} patch={patch} />
        {error ? <Alert tone="error">{error}</Alert> : null}
      </form>
    </FloatingDialog>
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
  const [adding, setAdding] = useState(false);
  const [moving, setMoving] = useState<FollowupRow | null>(null);
  const planned = items.some((i) => i.status === 'OPEN');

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
    <section id="followups" className="above-mark @container flex flex-col gap-4 rounded-card border border-line bg-surface px-4 py-3.5 sm:px-6 sm:py-5">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="text-lg leading-tight font-semibold text-ink">Follow-ups</h2>
        <Button type="button" variant="outline" aria-haspopup="dialog" onClick={() => setAdding(true)}>
          <Plus aria-hidden /> Add follow-up
        </Button>
      </div>

      {error ? <Alert tone="error">{error}</Alert> : null}

      {planned ? null : <p className="-mt-3 text-sm text-muted">None planned.</p>}

      {items.length ? (
        <ul className="divide-y divide-line border-t border-line empty:hidden">
          {items.map((item) => {
            const badge = formatDueBadge(item.dueDate, today);
            const open = item.status === 'OPEN';
            return (
              <li key={item.id} className="flex flex-col gap-3 py-3.5 @md:flex-row @md:items-center @md:justify-between">
                <div className="min-w-0 @md:flex-1">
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
                      {open ? badge.label : item.status === 'DONE' ? 'Done' : 'Removed'}
                    </span>
                    {item.assignedToName && item.assignedToId !== viewerId ? (
                      <span className="text-[13px] text-muted">For {item.assignedToName}</span>
                    ) : null}
                  </div>
                  {item.note ? <p className={cn('mt-1 text-[15px] break-words', open ? 'text-ink' : 'text-muted')}>{item.note}</p> : null}
                </div>
                {open ? (
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      className="@max-md:flex-1"
                      disabled={pending && busyId === item.id}
                      onClick={() => act(item.id, 'DONE')}
                    >
                      {pending && busyId === item.id ? <Loader2 className="animate-spin" /> : <Check aria-hidden />} Mark done
                    </Button>
                    <Button type="button" variant="outline" className="@max-md:flex-1" disabled={pending && busyId === item.id} onClick={() => setMoving(item)} aria-haspopup="dialog">
                      Reschedule
                    </Button>
                    <Button type="button" variant="ghost" disabled={pending && busyId === item.id} onClick={() => act(item.id, 'DISMISSED')}>
                      Remove
                    </Button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {adding ? <FollowupScheduler customerId={customerId} visitId={visitId} onClose={() => setAdding(false)} /> : null}

      {moving ? (
        <RescheduleDialog
          key={moving.id}
          item={moving}
          onClose={() => setMoving(null)}
          onMoved={() => {
            setMoving(null);
            router.refresh();
          }}
        />
      ) : null}
    </section>
  );
}
