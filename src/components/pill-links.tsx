'use client';

import { useEffect, useRef, useState } from 'react';
import Link from '@/components/app-link';
import { m } from 'motion/react';
import { CountBadge } from '@/components/count-badge';
import { GLIDE } from '@/components/motion/presets';
import { cn } from '@/lib/utils';

export type PillLink = { key: string; label: string; href: string; /** Waiting items, shown as a badge after the label. */ count?: number };

/**
 * A row of filter links that look like pills (the BrandSwitcher language). The active fill glides to the tapped pill at once,
 * before the server answers. `segmented` sits the pills inside one rail (a single choice like document type);
 * `chips` keeps them apart (status). On a phone the row scrolls sideways and keeps the active pill in view.
 */
export function PillLinks({
  items,
  current,
  label,
  layoutId,
  variant = 'chips',
  className,
}: {
  items: PillLink[];
  current: string;
  label: string;
  layoutId: string;
  variant?: 'segmented' | 'chips';
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState(current);
  useEffect(() => setPicked(current), [current]);

  useEffect(() => {
    const strip = box.current;
    const active = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!strip || !active || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollTo({ left: active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2 });
  }, [current]);

  const segmented = variant === 'segmented';
  return (
    <nav aria-label={label} className={cn('min-w-0', className)}>
      <div ref={box} className="-mx-4 overflow-x-auto px-4 py-0.5 no-scrollbar md:mx-0 md:px-0">
        <div className={cn('flex w-max items-center', segmented ? 'gap-1 rounded-full border border-line bg-surface p-1' : 'gap-2')}>
          {items.map((it) => {
            const on = picked === it.key;
            return (
              <Link
                key={it.key || 'all'}
                href={it.href}
                scroll={false}
                onClick={() => setPicked(it.key)}
                aria-current={current === it.key ? 'page' : undefined}
                className={cn(
                  'press-sm relative isolate inline-flex items-center rounded-full text-[13px] whitespace-nowrap transition-colors',
                  segmented ? 'h-10 px-3 sm:px-4' : 'h-11 border px-4',
                  on
                    ? 'border-transparent font-semibold text-on-primary'
                    : segmented
                      ? 'font-medium text-ink-2 hover:bg-tint hover:text-ink'
                      : 'border-line bg-surface font-medium text-ink-2 hover:bg-tint hover:text-ink',
                )}
              >
                {on ? <m.span layoutId={layoutId} transition={GLIDE} className="absolute inset-0 -z-10 rounded-full bg-primary" aria-hidden /> : null}
                {it.label}
                {it.count ? <CountBadge n={it.count} className="ml-1.5" /> : null}
              </Link>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
