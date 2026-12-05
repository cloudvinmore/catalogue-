'use client';

import { useRef } from 'react';
import { Search, X } from 'lucide-react';
import { Input } from '@/components/ui/form';
import { cn } from '@/lib/utils';

/** The in-page filter box of the back-office lists: search icon, instant typing, one-tap clear. Filtering happens in the caller. */
export function SearchField({
  value,
  onChange,
  label,
  placeholder,
  name,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Accessible name: say which fields are searched. */
  label: string;
  placeholder: string;
  name: string;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={cn('relative', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" aria-hidden />
      <Input
        ref={input}
        type="search"
        enterKeyHint="search"
        name={name}
        aria-label={label}
        placeholder={placeholder}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        maxLength={60}
        className="pr-12 pl-11 [&::-webkit-search-cancel-button]:appearance-none"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            onChange('');
            input.current?.focus();
          }}
          className="press-sm absolute top-0 right-0 flex size-11 items-center justify-center rounded-full text-muted hover:text-ink"
        >
          <X className="size-4" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
