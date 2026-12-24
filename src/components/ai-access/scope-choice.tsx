'use client';

import { useId } from 'react';
import { SCOPE_LABEL, SCOPE_NOTE, type McpScope } from '@/lib/mcp/scopes';
import { cn } from '@/lib/utils';

/** What an assistant may read: one card per kind of access the person can have. */
export function ScopeChoice<S extends McpScope>({ scopes, value, onChange }: { scopes: readonly S[]; value: S; onChange: (scope: S) => void }) {
  const id = useId();
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-2 text-[13px] font-semibold text-ink-2">What it can read</legend>
      {scopes.map((s) => (
        <label
          key={s}
          className={cn(
            'press-sm flex min-h-14 cursor-pointer items-start gap-3 rounded-field border px-3.5 py-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary',
            value === s ? 'border-primary bg-primary/5 ring-1 ring-primary/25' : 'border-line bg-surface hover:border-line-strong hover:bg-tint/45',
          )}
        >
          <input type="radio" name={id} value={s} checked={value === s} onChange={() => onChange(s)} aria-describedby={`${id}-${s}`} className="mt-0.5 size-4 shrink-0 accent-primary" />
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-ink">{SCOPE_LABEL[s]}</span>
            <span id={`${id}-${s}`} className="mt-0.5 block text-[13px] leading-snug text-pretty text-muted">
              {SCOPE_NOTE[s]}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
