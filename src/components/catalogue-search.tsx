'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search, X } from 'lucide-react';
import { Input } from '@/components/ui/form';

const WAIT_MS = 400;

/**
 * The catalogue's own search box, results as you type (the dealer screen; staff search from the top bar). It is a plain GET form,
 * so Enter works before the page has hydrated; once it has, typing replaces the address after a short pause (no history entry per
 * letter) and the × clears it. `keep` are the other filters of the address, carried along; the letter and the load-more position
 * are dropped, a new search starts at the top.
 */
export function CatalogueSearch({ basePath, q, keep, placeholder, label }: { basePath: string; q?: string; keep: Record<string, string | undefined>; placeholder: string; label: string }) {
  const router = useRouter();
  const [value, setValue] = useState(q ?? '');
  const timer = useRef<number | null>(null);

  // Another search arrived through the address (Back, a link): show it.
  useEffect(() => setValue(q ?? ''), [q]);
  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current);
  }, []);

  const go = (term: string) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(keep)) if (v) sp.set(k, v);
    const t = term.trim();
    if (t) sp.set('q', t.slice(0, 60));
    const s = sp.toString();
    router.replace(s ? `${basePath}?${s}` : basePath, { scroll: false });
  };
  const later = (term: string) => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (term.trim() !== (q ?? '')) go(term);
    }, WAIT_MS);
  };

  return (
    <form
      action={basePath}
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        if (timer.current) window.clearTimeout(timer.current);
        go(value);
      }}
      className="above-mark relative"
    >
      {Object.entries(keep).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
      <Input
        type="search"
        name="q"
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          later(e.target.value);
        }}
        maxLength={60}
        placeholder={placeholder}
        aria-label={label}
        autoComplete="off"
        enterKeyHint="search"
        className="pr-11 pl-10 [&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            setValue('');
            if (timer.current) window.clearTimeout(timer.current);
            go('');
          }}
          className="absolute top-1/2 right-0.5 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:text-ink"
        >
          <X className="size-4" aria-hidden />
        </button>
      ) : null}
    </form>
  );
}
