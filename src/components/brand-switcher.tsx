'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { cn } from '@/lib/utils';

export type BrandSwitcherItem = { view: string; label: string; href: string; dot?: string };

/**
 * The compact catalogue switcher (All brands / VESLA / Wonderwud / General only). On a phone the strip scrolls sideways, so the
 * active pill is centred on load and whenever the brand changes: the one you are in is never hidden past the screen edge.
 */
export function BrandSwitcher({ items, current }: { items: BrandSwitcherItem[]; current: string }) {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const strip = box.current;
    const active = strip?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!strip || !active) return;
    strip.scrollTo({ left: active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2 }); // sideways only; the page never moves
  }, [current]);

  return (
    <div ref={box} role="group" aria-label="Brand" translate="no" className="relative -mx-4 overflow-x-auto px-4 no-scrollbar md:mx-0 md:px-0">
      <div className="flex w-max items-center gap-2">
        {items.map((v) => (
          <Link
            key={v.view}
            href={v.href}
            aria-current={current === v.view ? 'true' : undefined}
            className={cn(
              'flex items-center gap-2 rounded-full border px-4 py-2 text-xs whitespace-nowrap transition-colors duration-200',
              current === v.view
                ? 'border-primary bg-primary font-semibold text-on-primary ring-1 ring-gold/40'
                : 'border-line bg-surface font-medium text-ink-2 hover:border-gold/50 hover:bg-tint hover:text-ink',
            )}
          >
            {v.dot && current !== v.view ? <span className={cn('size-1.5 rounded-full', v.dot)} aria-hidden /> : null}
            {v.label}
          </Link>
        ))}
      </div>
    </div>
  );
}
