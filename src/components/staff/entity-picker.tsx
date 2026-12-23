'use client';

import { useId } from 'react';
import { ENTITY_LIST, entityOf, namedEntity } from '@/lib/entities';
import { cn } from '@/lib/utils';

/**
 * INDFURN or Vinmore, for `profiles.organisation`. `value` is what is stored: with nothing stored, or an older spelling that
 * names neither, no option is selected and saving leaves it as it was. `code` (the Staff ID) says what the card shows meanwhile.
 */
export function EntityPicker({
  value,
  onChange,
  code,
  error,
  className,
}: {
  value: string | null | undefined;
  onChange: (value: string) => void;
  code?: string | null;
  error?: string;
  className?: string;
}) {
  const id = useId();
  const selected = namedEntity(value);
  const note = selected ? null : value ? `Saved as “${value}”. Choose one to replace it.` : code ? `Not set. The ID card shows ${entityOf({ employee_code: code }).label}, from the Staff ID.` : null;
  return (
    <fieldset className={cn('flex min-w-0 flex-col', className)} aria-describedby={error || note ? `${id}-note` : undefined}>
      <legend className="mb-1.5 text-[13px] font-semibold text-ink-2">Organisation</legend>
      <div className="grid grid-cols-2 gap-1 rounded-full border border-field bg-surface p-1">
        {ENTITY_LIST.map((e) => {
          const on = selected?.value === e.value;
          return (
            <label
              key={e.value}
              className={cn(
                'press-sm hit-44 relative flex min-h-9 cursor-pointer items-center justify-center rounded-full px-2 text-sm font-semibold transition-colors duration-200 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary',
                on ? 'bg-primary/[0.1] text-ink ring-1 ring-inset ring-primary/45' : 'text-ink-2 hover:text-ink',
              )}
            >
              <input type="radio" name={`organisation-${id}`} value={e.value} checked={on} onChange={() => onChange(e.value)} className="sr-only" />
              <span translate="no">{e.label}</span>
            </label>
          );
        })}
      </div>
      {error || note ? (
        <p id={`${id}-note`} className={cn('mt-1.5 text-xs text-pretty', error ? 'font-medium text-danger' : 'text-muted')}>
          {error ?? note}
        </p>
      ) : null}
    </fieldset>
  );
}
