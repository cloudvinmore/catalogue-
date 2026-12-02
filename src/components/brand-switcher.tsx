'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { m } from 'motion/react';
import { GLIDE } from '@/components/motion/presets';
import { cn } from '@/lib/utils';

export type BrandSwitcherItem = { view: string; label: string; href: string; dot?: string };

/**
 * The compact catalogue switcher (All brands / VESLA / Wonderwud / General only). The active fill glides to the tapped pill at
 * once (optimistic, before the server answers). On a phone the strip scrolls sideways, so the active pill is centred on load and
 * whenever the brand changes: the one you are in is never hidden past the screen edge.
 */
export function BrandSwitcher({ items, current }: { items: BrandSwitcherItem[]; current: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState(current);
  useEffect(() => setPicked(current), [current]);

  useEffect(() => {
    const strip = box.current;
    const active = strip?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!strip || !active) return;
    strip.scrollTo({ left: active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2 }); // sideways only; the page never moves
  }, [current]);

  return (
    <div ref={box} role="group" aria-label="Brand" translate="no" className="relative -mx-4 overflow-x-auto px-4 py-0.5 no-scrollbar md:mx-0 md:px-0">
      <div className="flex w-max items-center gap-2">
        {items.map((v) => {
          const on = picked === v.view;
          return (
            <Link
              key={v.view}
              href={v.href}
              onClick={() => setPicked(v.view)}
              aria-current={current === v.view ? 'true' : undefined}
              className={cn(
                'press relative isolate flex h-11 items-center gap-2 rounded-full border px-4 text-[13px] whitespace-nowrap',
                on ? 'border-transparent font-semibold text-on-primary' : 'border-line bg-surface font-medium text-ink-2 hover:border-gold/50 hover:bg-tint hover:text-ink',
              )}
            >
              {on ? <m.span layoutId="brand-switcher-pill" transition={GLIDE} className="absolute inset-0 -z-10 rounded-full bg-primary ring-1 ring-gold/40" aria-hidden /> : null}
              {v.dot && !on ? <span className={cn('size-1.5 rounded-full', v.dot)} aria-hidden /> : null}
              {v.label}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
