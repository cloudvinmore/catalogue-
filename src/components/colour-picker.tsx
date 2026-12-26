'use client';

import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { ColourSwatch } from '@/components/ui/colour-swatch';
import { Input } from '@/components/ui/form';
import type { ColourOption } from '@/lib/catalogue-shared';
import { COLOUR_FAMILIES, colourFamily, colourLabel } from '@/lib/color-presets';
import { cn } from '@/lib/utils';

/** Fewer than this and one short list is quicker to read than headings and a search box. */
const LONG = 10;

const TILE = 'press-sm flex min-h-12 w-full min-w-0 items-center gap-2.5 rounded-field border px-3 text-left text-sm transition-colors';
const tile = (on: boolean) => cn(TILE, on ? 'border-primary bg-tint font-semibold text-ink' : 'border-line bg-surface font-medium text-ink-2 hover:border-line-strong hover:text-ink');

/**
 * Choosing a catalogue colour: a quick search, then the colours under their family (Whites & creams, Woods & browns, …), the most
 * used first. Names are shown tidied (`colourLabel`); `onPick` gets the name as it is stored, because that is what the filter matches.
 */
export function ColourPicker({ colours, value, onPick }: { colours: ColourOption[]; value?: string; onPick: (name: string | undefined) => void }) {
  const [find, setFind] = useState('');
  const chosen = value?.toLowerCase();
  const long = colours.length >= LONG;
  const groups = useMemo(() => {
    const term = find.trim().toLowerCase();
    const list = term ? colours.filter((c) => c.name.toLowerCase().includes(term) || colourLabel(c.name).toLowerCase().includes(term)) : colours;
    if (!long || term) return [{ family: null, list }];
    return COLOUR_FAMILIES.map((family) => ({ family, list: list.filter((c) => colourFamily(c.name, c.hex) === family) })).filter((g) => g.list.length);
  }, [colours, find, long]);

  return (
    <div className="flex flex-col gap-4">
      {long ? (
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 z-[3] size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a colour" aria-label="Find a colour" autoComplete="off" className="pl-10" />
        </div>
      ) : null}
      {find.trim() ? null : (
        <button type="button" aria-pressed={!chosen} onClick={() => onPick(undefined)} className={tile(!chosen)}>
          Any colour
        </button>
      )}
      {groups.map((g) => (
        <section key={g.family ?? 'all'} aria-label={g.family ?? 'Colours'} className="flex flex-col gap-2">
          {g.family ? <h4 className="text-[13px] font-semibold text-ink-2">{g.family}</h4> : null}
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {g.list.map((c) => (
              <li key={c.name} className="min-w-0">
                <button type="button" aria-pressed={chosen === c.name.toLowerCase()} onClick={() => onPick(c.name)} className={tile(chosen === c.name.toLowerCase())}>
                  <ColourSwatch hex={c.hex} name={c.name} size="chip" />
                  <span className="min-w-0 flex-1 leading-snug break-words">{colourLabel(c.name)}</span>
                  <span className="shrink-0 text-xs font-normal text-muted tabular-nums">{c.products}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {groups.some((g) => g.list.length) ? null : <p className="py-4 text-center text-sm text-muted">No colour matches “{find.trim()}”.</p>}
    </div>
  );
}
