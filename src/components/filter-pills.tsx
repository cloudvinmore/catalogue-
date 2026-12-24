'use client';

import { useId, useRef } from 'react';
import { m } from 'motion/react';
import { GLIDE } from '@/components/motion/presets';
import { FILTER_FILL } from '@/components/ui/pill-styles';
import { useScrollFade } from '@/lib/use-scroll-fade';
import { cn } from '@/lib/utils';

/**
 * A scrolling row of single-choice filter buttons, with optional counts. The active fill glides to the tapped pill (the same
 * spring as every other pill row); each row gets its own layoutId so two rows on one screen never trade fills.
 * `wrap` is for a row with more choices than fit: it still scrolls on a phone and wraps from 768px, where a mouse has no scrollbar.
 * `labels` gives the visible words where an option's key is not what people should read.
 */
export function Pills<T extends string>({ label, value, options, counts, labels, onChange, wrap = false }: { label: string; value: T; options: readonly T[]; counts?: Record<string, number>; labels?: Partial<Record<T, string>>; onChange: (v: T) => void; wrap?: boolean }) {
  const rowId = useId();
  const rail = useRef<HTMLDivElement>(null);
  useScrollFade(rail);
  return (
    <div ref={rail} role="group" aria-label={label} className="scroll-fade-x -mx-4 overflow-x-auto px-4 py-0.5 [scrollbar-width:none] md:mx-0 md:px-0">
      <div className={cn('flex w-max gap-1.5', wrap && 'md:w-auto md:flex-wrap')}>
        {options.map((o) => {
          const on = value === o;
          return (
            <button
              key={o}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(o)}
              className={cn(
                'press-sm hit-44 relative isolate inline-flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors duration-200',
                on ? 'border-transparent font-semibold text-ink' : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink',
              )}
            >
              {on ? <m.span layoutId={`pills-${rowId}`} transition={GLIDE} className={FILTER_FILL} aria-hidden /> : null}
              {labels?.[o] ?? o}
              {counts ? <span className={cn('tabular-nums transition-colors duration-200', on ? 'text-ink-2' : 'text-muted')}>{counts[o] ?? 0}</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
