'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarPlus, Check, Loader2, X } from 'lucide-react';
import { scheduleFollowup, updateFollowupStatus } from '@/app/(internal)/customers/actions';
import { showFlash } from '@/components/flash';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Input } from '@/components/ui/form';
import { runSafeAction } from '@/lib/net-action';
import { addDaysIst, formatDueBadge, todayIstDate, type FollowupRow } from '@/lib/followups-shared';
import { cn } from '@/lib/utils';

type PresetKey = '1' | '3' | '7' | 'custom';

export function FollowupScheduler({
  customerId,
  visitId = null,
  onScheduled,
  compact = false,
}: {
  customerId: string;
  visitId?: string | null;
  onScheduled?: () => void;
  compact?: boolean;
}) {
  const router = useRouter();
  const [preset, setPreset] = useState<PresetKey>('1');
  const [customDate, setCustomDate] = useState(() => addDaysIst(1));
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const dueDate = preset === 'custom' ? customDate : addDaysIst(Number(preset));

  function pickPreset(key: PresetKey) {
    setPreset(key);
    setError(null);
    if (key !== 'custom') setCustomDate(addDaysIst(Number(key)));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await runSafeAction(() => scheduleFollowup({ customerId, visitId, dueDate, note }));
      if (!res.ok) return setError(res.error);
      setNote('');
      showFlash('Follow-up reminder scheduled');
      router.refresh();
      onScheduled?.();
    });
  }

  return (
    <form onSubmit={submit} className={cn('flex flex-col gap-3', !compact && 'rounded-panel border border-line bg-paper p-3.5')}>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Follow-up when">
        {(
          [
            { key: '1', label: 'Tomorrow' },
            { key: '3', label: 'In 3 days' },
            { key: '7', label: 'In 7 days' },
            { key: 'custom', label: 'Custom date' },
          ] as const
        ).map((o) => (
          <button
            key={o.key}
            type="button"
            role="radio"
            aria-checked={preset === o.key}
            onClick={() => pickPreset(o.key)}
            className={cn(
              'press-sm hit-44 inline-flex h-10 items-center rounded-full border px-3.5 text-xs font-semibold transition-colors',
              preset === o.key
                ? 'border-primary bg-primary text-on-primary'
                : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink',
            )}
          >
            {o.label}
          </button>
        ))}
      </div>

      {preset === 'custom' ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={`followup-date-${customerId}`} className="micro text-muted">
            Due date
          </label>
          <Input
            id={`followup-date-${customerId}`}
            type="date"
            value={customDate}
            min={todayIstDate()}
            onChange={(e) => setCustomDate(e.target.value)}
            required
          />
        </div>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          type="text"
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Optional note (e.g. Confirm fabric swatch & quote)"
          aria-label="Follow-up note"
          className="flex-1"
        />
        <Button type="submit" disabled={pending} className="shrink-0">
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <CalendarPlus aria-hidden />}
          Schedule Follow-up
        </Button>
      </div>

      {error ? <Alert tone="error">{error}</Alert> : null}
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
        <h2 className="font-display text-[22px] leading-tight font-medium tracking-[-0.01em] text-ink">Follow-ups</h2>
        <p className="mt-1 text-xs text-muted">Reminders appear on your Home screen on the morning they fall due.</p>
      </div>

      {error ? <Alert tone="error">{error}</Alert> : null}

      {items.length ? (
        <ul className="divide-y divide-line border-t border-line">
          {items.map((item) => {
            const badge = formatDueBadge(item.dueDate, today);
            const open = item.status === 'OPEN';
            return (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums',
                        !open
                          ? 'bg-tint text-muted line-through'
                          : badge.overdue
                            ? 'bg-danger/10 text-danger'
                            : badge.isToday
                              ? 'bg-gold-soft text-gold-ink'
                              : 'bg-tint text-ink-2',
                      )}
                    >
                      {open ? badge.label : item.status === 'DONE' ? 'Done' : 'Dismissed'}
                    </span>
                    {item.assignedToName && item.assignedToId !== viewerId ? (
                      <span className="text-xs text-muted">For {item.assignedToName}</span>
                    ) : null}
                  </div>
                  {item.note ? <p className={cn('mt-1 text-sm', open ? 'text-ink' : 'text-muted')}>{item.note}</p> : null}
                </div>
                {open ? (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      className="hit-44"
                      variant="outline"
                      disabled={pending && busyId === item.id}
                      onClick={() => act(item.id, 'DONE')}
                    >
                      {pending && busyId === item.id ? <Loader2 className="animate-spin" /> : <Check aria-hidden />} Done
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
