'use client';

import { useEffect, useRef, useState } from 'react';
import Link from '@/components/app-link';
import { m } from 'motion/react';
import { GLIDE } from '@/components/motion/presets';
import { useScrollFade } from '@/lib/use-scroll-fade';
import { cn } from '@/lib/utils';

/** One chip: `key` '' is "All". `href` comes from the page, so a chip keeps the order and filters already chosen. */
export type CategoryChipItem = { key: string; label: string; href: string };

const chip = 'press-sm hit-44 relative isolate flex h-10 shrink-0 items-center whitespace-nowrap rounded-full border px-4 text-xs';

/**
 * Category pills in the active brand theme, one row at every width (it scrolls sideways, fading its edge while more is hidden; it
 * never wraps into a wall of chips above the photos). The active fill glides to the tapped chip straight away, and the active chip
 * is scrolled into view. Shared by the staff and dealer catalogues.
 */
export function CategoryChipRow({ items, active, layoutId = 'category-chip-pill', className }: { items: CategoryChipItem[]; active?: string; layoutId?: string; className?: string }) {
  const [picked, setPicked] = useState<string | undefined>(active);
  const rail = useRef<HTMLElement>(null);
  useEffect(() => setPicked(active), [active]);
  useScrollFade(rail);

  useEffect(() => {
    const strip = rail.current;
    const current = strip?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!strip || !current || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollTo({ left: current.offsetLeft - (strip.clientWidth - current.offsetWidth) / 2 });
  }, [active]);

  return (
    <nav ref={rail} aria-label="Category" className={cn('scroll-fade-x -mx-4 flex items-center gap-2 overflow-x-auto px-4 py-1 no-scrollbar md:mx-0 md:px-0', className)}>
      {items.map((it) => {
        const on = (picked ?? '') === it.key;
        return (
          <Link
            key={it.key || 'all'}
            href={it.href}
            replace
            scroll={false}
            onClick={() => setPicked(it.key || undefined)}
            aria-current={(active ?? '') === it.key ? 'true' : undefined}
            className={cn(chip, on ? 'border-transparent font-semibold text-on-primary' : 'border-line bg-surface font-medium text-ink-2 hover:border-gold/50 hover:bg-tint hover:text-ink')}
          >
            {on ? <m.span layoutId={layoutId} transition={GLIDE} className="absolute inset-0 -z-10 rounded-full bg-primary ring-1 ring-gold/40" aria-hidden /> : null}
            {it.label}
          </Link>
        );
      })}
    </nav>
  );
}
