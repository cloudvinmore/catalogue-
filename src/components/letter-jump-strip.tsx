'use client';

import { useEffect, useRef, useState } from 'react';
import Link from '@/components/app-link';
import { m } from 'motion/react';
import { GLIDE } from '@/components/motion/presets';
import { FILTER_FILL } from '@/components/ui/pill-styles';
import { useScrollFade } from '@/lib/use-scroll-fade';
import { cn } from '@/lib/utils';

export type LetterJumpItem = {
  /** '' for All, else 'A'–'Z' or '#'. */
  key: string;
  label: string;
  href: string;
  disabled: boolean;
};

/**
 * Contextual horizontal A–Z letter jump strip shown ONLY in A–Z sort mode.
 * Scrolls sideways with `.scroll-fade-x` (never overlays gallery photos) and keeps >= 44px tap height via `hit-44`
 * (`h-9` + `py-1` outer padding = 44px unclipped hit zone). Disabled letters stay softly dimmed and non-clickable.
 */
export function LetterJumpStrip({ items, active = '', layoutId, className }: { items: LetterJumpItem[]; active?: string; layoutId: string; className?: string }) {
  const rail = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState(active);
  useEffect(() => setPicked(active), [active]);
  useScrollFade(rail);

  useEffect(() => {
    const strip = rail.current;
    const current = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!strip || !current || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollTo({ left: current.offsetLeft - (strip.clientWidth - current.offsetWidth) / 2 });
  }, [active]);

  return (
    <nav aria-label="Jump to starting letter" className={cn('min-w-0', className)}>
      <div ref={rail} className="scroll-fade-x -mx-4 overflow-x-auto px-4 py-1 no-scrollbar md:mx-0 md:px-0">
        <div className="flex w-max items-center gap-1">
          {items.map((item) => {
            const on = picked === item.key;
            const isAll = item.key === '';
            const base = cn(
              'hit-44 relative isolate inline-flex h-9 shrink-0 items-center justify-center rounded-full border text-xs tracking-[0.04em] whitespace-nowrap transition-colors',
              isAll ? 'px-3.5' : 'min-w-9 px-2 tabular-nums',
            );
            if (item.disabled && !on) {
              return (
                <button
                  key={item.key || 'all'}
                  type="button"
                  disabled
                  aria-label={`No products starting with ${item.label}`}
                  className={cn(base, 'cursor-not-allowed border-transparent bg-transparent font-medium text-muted/35')}
                >
                  {item.label}
                </button>
              );
            }
            return (
              <Link
                key={item.key || 'all'}
                href={item.href}
                prefetch={false}
                replace
                scroll={false}
                onClick={() => setPicked(item.key)}
                aria-current={active === item.key ? 'page' : undefined}
                className={cn(
                  base,
                  'press-sm',
                  on
                    ? 'border-transparent font-semibold text-ink'
                    : 'border-line bg-surface font-medium text-ink-2 hover:border-line-strong hover:bg-tint hover:text-ink',
                )}
              >
                {on ? <m.span layoutId={layoutId} transition={GLIDE} className={FILTER_FILL} aria-hidden /> : null}
                {item.label}
              </Link>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
