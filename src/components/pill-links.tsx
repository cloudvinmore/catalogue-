'use client';

import { useEffect, useRef, useState } from 'react';
import Link from '@/components/app-link';
import { m } from 'motion/react';
import { CountBadge } from '@/components/count-badge';
import { GLIDE } from '@/components/motion/presets';
import { FILTER_FILL, TRAY, TRAY_FILL } from '@/components/ui/pill-styles';
import { useScrollFade } from '@/lib/use-scroll-fade';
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
  useScrollFade(box);

  useEffect(() => {
    const strip = box.current;
    const active = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!strip || !active || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollTo({ left: active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2 });
  }, [current]);

  const segmented = variant === 'segmented';
  return (
    <nav aria-label={label} className={cn('min-w-0', className)}>
      <div ref={box} className="scroll-fade-x -mx-4 overflow-x-auto px-4 py-0.5 no-scrollbar md:mx-0 md:px-0">
        <div className={cn('flex w-max items-center', segmented ? cn('gap-1', TRAY) : 'gap-2')}>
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
                  segmented ? 'hit-44 h-10 px-3 sm:px-4' : 'h-11 border px-4',
                  on
                    ? 'border-transparent font-semibold text-ink'
                    : segmented
                      ? 'font-medium text-ink-2 hover:text-ink'
                      : 'border-line bg-surface font-medium text-ink-2 hover:bg-tint hover:text-ink',
                )}
              >
                {on ? <m.span layoutId={layoutId} transition={GLIDE} className={segmented ? TRAY_FILL : FILTER_FILL} aria-hidden /> : null}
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
