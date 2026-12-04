'use client';

import { cn } from '@/lib/utils';

/** A scrolling row of single-choice filter buttons, with optional counts. */
export function Pills<T extends string>({ label, value, options, counts, onChange }: { label: string; value: T; options: readonly T[]; counts?: Record<string, number>; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="-mx-4 overflow-x-auto px-4 py-0.5 [scrollbar-width:none] md:mx-0 md:px-0">
      <div className="flex w-max gap-1.5">
        {options.map((o) => (
          <button
            key={o}
            type="button"
            aria-pressed={value === o}
            onClick={() => onChange(o)}
            className={cn(
              'press hit-44 inline-flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap',
              value === o ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink hover:border-line-strong',
            )}
          >
            {o}
            {counts ? <span className={cn('tabular-nums', value === o ? 'text-on-primary/75' : 'text-muted')}>{counts[o] ?? 0}</span> : null}
          </button>
        ))}
      </div>
    </div>
  );
}
