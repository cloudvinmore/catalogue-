'use client';

import { useState } from 'react';
import { DateInput } from '@/components/ui/date-input';
import { formatDayRange, istDay, monthStart, weekStart } from '@/lib/ist-date';
import { cn } from '@/lib/utils';
import { FILTER_ON } from '@/components/ui/pill-styles';

type Range = { from: string; to: string };
const NONE: Range = { from: '', to: '' };

/** 44px choice of a filter form: a soft tint when it is on, so Apply stays the one filled button. */
export const CHOICE = 'press-sm inline-flex min-h-11 cursor-pointer items-center rounded-full border px-4 text-sm font-medium transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary';
export const CHOICE_OFF = 'border-line-strong bg-surface text-ink hover:bg-tint/60';

/**
 * A date range in a filter form: one tap for the usual ones, two dates only for "Pick dates". The form receives `from` and `to`
 * (YYYY-MM-DD, empty = open), whichever way they were chosen.
 */
export function DateRangeField({ legend, defaultValue, names = ['from', 'to'], anyLabel = 'Any time' }: { legend: string; defaultValue: Range; names?: [string, string]; anyLabel?: string }) {
  const today = istDay();
  const presets: { key: string; label: string; range: Range }[] = [
    { key: 'any', label: anyLabel, range: NONE },
    { key: 'today', label: 'Today', range: { from: today, to: today } },
    { key: 'week', label: 'This week', range: { from: weekStart(today), to: today } },
    { key: 'month', label: 'This month', range: { from: monthStart(today), to: today } },
  ];
  const match = (r: Range) => presets.find((p) => p.range.from === r.from && p.range.to === r.to)?.key ?? 'pick';
  const [range, setRange] = useState(defaultValue);
  const [picked, setPicked] = useState(() => match(defaultValue));
  const picking = picked === 'pick';
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2.5 text-sm font-semibold text-ink">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {[...presets, { key: 'pick', label: 'Pick dates', range: range }].map((p) => (
          <button
            key={p.key}
            type="button"
            aria-pressed={picked === p.key}
            onClick={() => {
              setPicked(p.key);
              setRange(p.range);
            }}
            className={cn(CHOICE, picked === p.key ? FILTER_ON : CHOICE_OFF)}
          >
            {p.label}
          </button>
        ))}
      </div>
      {picking ? (
        <div className="mt-3 grid grid-cols-2 gap-3">
          {(['from', 'to'] as const).map((side, i) => (
            <label key={side} className="flex min-w-0 flex-col gap-1.5 text-[13px] font-medium text-ink-2">
              {side === 'from' ? 'From' : 'To'}
              <DateInput name={names[i]} value={range[side]} onChange={(e) => setRange((r) => ({ ...r, [side]: e.target.value }))} className="h-12 min-w-0 text-base font-normal" />
            </label>
          ))}
        </div>
      ) : (
        <>
          <input type="hidden" name={names[0]} value={range.from} />
          <input type="hidden" name={names[1]} value={range.to} />
          {picked === 'any' ? null : <p className="mt-2 text-[13px] text-muted tabular-nums">{formatDayRange(range.from, range.to)}</p>}
        </>
      )}
    </fieldset>
  );
}
