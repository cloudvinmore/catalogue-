'use client';

import { useId, useState } from 'react';
import { Input, Textarea } from '@/components/ui/form';
import { FILTER_ON } from '@/components/ui/pill-styles';
import { DateInput } from '@/components/ui/date-input';
import { addDaysIst, clockValue, FOLLOWUP_METHODS, FOLLOWUP_NOTE_MAX, readFollowupNote, todayIstDate, writeFollowupNote, type FollowupMethod } from '@/lib/followups-shared';
import { cn } from '@/lib/utils';

type When = 'tomorrow' | 'two' | 'custom';
export type FollowupDraft = { when: When; date: string; time: string; method: FollowupMethod; note: string };

const DEFAULT_TIME = '10:30';
/** One tap for the usual ones; anything else is typed. */
const REASONS = ['Confirm their decision', 'Send the quotation', 'Discuss the price', 'Share more products'];
const dateFor = (d: Pick<FollowupDraft, 'when' | 'date'>) => (d.when === 'tomorrow' ? addDaysIst(1) : d.when === 'two' ? addDaysIst(2) : d.date);
const whenFor = (date: string): When => (date === addDaysIst(1) ? 'tomorrow' : date === addDaysIst(2) ? 'two' : 'custom');

export const newFollowupDraft = (days = 1): FollowupDraft => ({ when: whenFor(addDaysIst(days)), date: addDaysIst(days), time: DEFAULT_TIME, method: 'Call', note: '' });

/** An existing follow-up, ready to be moved. One that is already due starts at tomorrow. */
export function draftFromFollowup(dueDate: string, rawNote: string | null): FollowupDraft {
  const plan = readFollowupNote(rawNote);
  const date = dueDate > todayIstDate() ? dueDate : addDaysIst(1);
  return { when: whenFor(date), date, time: clockValue(plan.time) || (plan.method ? '' : DEFAULT_TIME), method: plan.method ?? 'Call', note: plan.note };
}

/** What the server actions take: a day and one note. */
export const followupPayload = (d: FollowupDraft) => ({ dueDate: dateFor(d), note: writeFollowupNote(d) });

export function useFollowupDraft(initial: () => FollowupDraft) {
  const [draft, setDraft] = useState(initial);
  return { draft, setDraft, patch: (p: Partial<FollowupDraft>) => setDraft((d) => ({ ...d, ...p })) };
}

export const choiceChip = (on: boolean) =>
  cn(
    'press-sm inline-flex min-h-11 items-center justify-center rounded-full border px-3 text-sm font-medium transition-colors',
    on ? FILTER_ON : 'border-line-strong bg-surface text-ink hover:bg-tint/40',
  );

/** Day, time, method and notes of a follow-up. The one set of fields for closing a visit, scheduling and rescheduling. */
export function FollowupFields({ draft, patch }: { draft: FollowupDraft; patch: (p: Partial<FollowupDraft>) => void }) {
  const id = useId();
  const days: { key: When; label: string }[] = [
    { key: 'tomorrow', label: 'Tomorrow' },
    { key: 'two', label: 'In 2 days' },
    { key: 'custom', label: 'Pick a date' },
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Follow-up day">
        {days.map((d) => (
          <button key={d.key} type="button" role="radio" aria-checked={draft.when === d.key} onClick={() => patch({ when: d.key, date: dateFor({ when: d.key, date: draft.date }) })} className={choiceChip(draft.when === d.key)}>
            {d.label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-[1.2fr_1fr] gap-2.5 sm:grid-cols-2 sm:gap-3">
        <label htmlFor={`${id}-date`} className="flex min-w-0 flex-col gap-1.5 text-[13px] font-semibold text-ink-2">
          Date
          <DateInput id={`${id}-date`} required min={todayIstDate()} value={dateFor(draft)} onChange={(e) => patch({ when: 'custom', date: e.target.value })} className="h-12 min-w-0 px-3 text-base font-normal tabular-nums [&::-webkit-calendar-picker-indicator]:ml-0" />
        </label>
        <label htmlFor={`${id}-time`} className="flex min-w-0 flex-col gap-1.5 text-[13px] font-semibold text-ink-2">
          Time
          <Input id={`${id}-time`} type="time" value={draft.time} onChange={(e) => patch({ time: e.target.value })} className="h-12 min-w-0 px-3 text-base font-normal tabular-nums [&::-webkit-calendar-picker-indicator]:ml-0" />
        </label>
      </div>
      <div className="flex flex-col gap-1.5">
        <p id={`${id}-method`} className="text-[13px] font-semibold text-ink-2">
          Method
        </p>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-labelledby={`${id}-method`}>
          {FOLLOWUP_METHODS.map((m) => (
            <button key={m} type="button" role="radio" aria-checked={draft.method === m} onClick={() => patch({ method: m })} className={choiceChip(draft.method === m)}>
              {m}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-note`} className="text-[13px] font-semibold text-ink-2">
          Reason
        </label>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Common reasons">
          {REASONS.map((r) => (
            <button key={r} type="button" aria-pressed={draft.note === r} onClick={() => patch({ note: draft.note === r ? '' : r })} className={choiceChip(draft.note === r)}>
              {r}
            </button>
          ))}
        </div>
        <Textarea id={`${id}-note`} required rows={2} maxLength={FOLLOWUP_NOTE_MAX} value={draft.note} onChange={(e) => patch({ note: e.target.value })} placeholder="What should be done or asked" className="text-base font-normal" />
      </div>
    </div>
  );
}
