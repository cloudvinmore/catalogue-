'use client';

import { useId, useState } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Tag-style input: Enter or comma adds a chip; suggestions via datalist. */
export function ChipInput({
  value,
  onChange,
  suggestions = [],
  placeholder,
  invalid,
  id,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  suggestions?: string[];
  placeholder?: string;
  invalid?: boolean;
  id?: string;
}) {
  const [draft, setDraft] = useState('');
  const listId = useId();

  function add(raw: string) {
    const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return;
    const next = [...value];
    for (const p of parts) {
      const match = suggestions.find((s) => s.toLowerCase() === p.toLowerCase()) ?? p;
      if (!next.some((v) => v.toLowerCase() === match.toLowerCase())) next.push(match);
    }
    onChange(next);
    setDraft('');
  }

  return (
    <div
      className={cn(
        'flex min-h-11 flex-wrap items-center gap-1.5 rounded-panel border border-field bg-surface px-3 py-1.5 focus-within:border-primary',
        invalid && 'border-danger',
      )}
    >
      {value.map((chip) => (
        <span key={chip} className="inline-flex items-center gap-1 rounded-tag bg-paper px-2 py-0.5 text-sm">
          {chip}
          <button type="button" aria-label={`Remove ${chip}`} onClick={() => onChange(value.filter((v) => v !== chip))} className="hit-44 text-muted hover:text-ink">
            <X className="size-3.5" />
          </button>
        </span>
      ))}
      <input
        id={id}
        aria-invalid={invalid || undefined}
        list={suggestions.length ? listId : undefined}
        value={draft}
        placeholder={value.length ? '' : placeholder}
        onChange={(e) => {
          const v = e.target.value;
          if (v.endsWith(',')) add(v);
          else setDraft(v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add(draft);
          } else if (e.key === 'Backspace' && !draft && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={() => add(draft)}
        className="min-w-28 flex-1 bg-transparent text-sm outline-none"
      />
      {suggestions.length ? (
        <datalist id={listId}>
          {suggestions.filter((s) => !value.includes(s)).map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      ) : null}
    </div>
  );
}
