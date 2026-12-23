'use client';

import { memo, useState } from 'react';
import { Plus, X } from 'lucide-react';

const SUGGESTED_TAGS = [
  'bestseller', 'new arrival', 'teak', 'solid wood', 'cushioned', 'stackable', 'foldable', 'outdoor',
  'rubber wood', 'metal', 'plastic', 'fabric', 'leatherette', 'armless', 'with arm', 'dining', 'office', 'cafeteria',
  'lounge', 'compact', 'premium', 'budget', 'glass top', 'marble top', 'laminate', 'revolving', 'height adjustable', 'knock-down',
] as const;
const FIRST = 8;
const MAX_TAGS = 20;
const MAX_LENGTH = 40;

const chip = 'hit-44 inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-medium';

/** Search words: the chosen ones first, a box to type your own (Enter or comma), and a short row of common ones. */
export const TagChipPicker = memo(function TagChipPicker({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const [all, setAll] = useState(false);
  const taken = new Set(value.map((v) => v.toLowerCase()));
  const open = SUGGESTED_TAGS.filter((t) => !taken.has(t));

  function add(raw: string) {
    const next = [...value];
    for (const part of raw.split(',')) {
      const tag = part.trim().slice(0, MAX_LENGTH);
      if (tag && next.length < MAX_TAGS && !next.some((v) => v.toLowerCase() === tag.toLowerCase())) next.push(tag);
    }
    if (next.length !== value.length) onChange(next);
    setDraft('');
  }

  return (
    <div className="flex flex-col gap-3">
      <label htmlFor="tags" className="text-[13px] font-semibold text-ink-2">
        Search tags
      </label>
      {value.length ? (
        <div className="flex flex-wrap gap-x-2 gap-y-3">
          {value.map((tag) => (
            <button key={tag} type="button" aria-label={`Remove ${tag}`} onClick={() => onChange(value.filter((v) => v !== tag))} className={`${chip} border-primary/45 bg-primary/[0.1] text-ink`}>
              {tag}
              <X className="size-3.5" aria-hidden />
            </button>
          ))}
        </div>
      ) : null}
      <input
        id="tags"
        value={draft}
        maxLength={200}
        placeholder="Type a word, press Enter"
        onChange={(e) => (e.target.value.endsWith(',') ? add(e.target.value) : setDraft(e.target.value))}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          add(draft);
        }}
        onBlur={() => draft.trim() && add(draft)}
        className="h-11 w-full max-w-sm rounded-panel border border-field bg-surface px-4 text-[15px] focus-visible:border-primary focus-visible:outline-none"
      />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-3">
        {(all ? open : open.slice(0, FIRST)).map((tag) => (
          <button key={tag} type="button" onClick={() => add(tag)} className={`${chip} border-line bg-surface text-ink-2 hover:bg-tint`}>
            <Plus className="size-3.5" aria-hidden />
            {tag}
          </button>
        ))}
        {open.length > FIRST ? (
          <button type="button" aria-expanded={all} onClick={() => setAll((a) => !a)} className="hit-44 h-9 px-2 text-[13px] font-semibold text-primary underline underline-offset-4">
            {all ? 'Show fewer tags' : 'Show more tags'}
          </button>
        ) : null}
      </div>
    </div>
  );
});
