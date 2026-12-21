'use client';

import { useEffect, useState } from 'react';
import Link from '@/components/app-link';
import { m } from 'motion/react';
import { GLIDE } from '@/components/motion/presets';
import { categoryHref, type CategoryChip } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

const chip = 'press-sm hit-44 relative isolate flex h-10 shrink-0 items-center whitespace-nowrap rounded-full border px-4 text-xs';

/** Horizontal category pills in the active brand theme. The active fill glides to the tapped chip straight away. */
export function CategoryChipRow({ categories, active, brand, sort, className }: { categories: CategoryChip[]; active?: string; brand?: string; sort?: 'newest' | 'name'; className?: string }) {
  const [picked, setPicked] = useState<string | undefined>(active);
  useEffect(() => setPicked(active), [active]);

  const allParams = new URLSearchParams();
  if (brand) allParams.set('brand', brand);
  if (sort === 'name') allParams.set('sort', 'name');
  const allQuery = allParams.toString();
  const items = [{ key: '', label: 'All', href: allQuery ? `/catalogue?${allQuery}` : '/catalogue' }, ...categories.map((c) => ({ key: c.category, label: c.category, href: categoryHref(c.category, brand, sort) }))];

  return (
    <div className={cn('-mx-4 flex items-center gap-2 overflow-x-auto px-4 py-1 no-scrollbar md:mx-0 md:flex-wrap md:overflow-visible md:px-0', className)}>
      {items.map((it) => {
        const on = (picked ?? '') === it.key;
        return (
          <Link
            key={it.key || 'all'}
            href={it.href}
            onClick={() => setPicked(it.key || undefined)}
            aria-current={(active ?? '') === it.key ? 'true' : undefined}
            className={cn(chip, on ? 'border-transparent font-semibold text-on-primary' : 'border-line bg-surface font-medium text-ink-2 hover:border-gold/50 hover:bg-tint hover:text-ink')}
          >
            {on ? <m.span layoutId="category-chip-pill" transition={GLIDE} className="absolute inset-0 -z-10 rounded-full bg-primary ring-1 ring-gold/40" aria-hidden /> : null}
            {it.label}
          </Link>
        );
      })}
    </div>
  );
}
