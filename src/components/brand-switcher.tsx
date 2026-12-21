'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { m } from 'motion/react';
import { GLIDE } from '@/components/motion/presets';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';
import { useScrollFade } from '@/lib/use-scroll-fade';
import { cn } from '@/lib/utils';

export type BrandSwitcherItem = { view: string; label: string; href: string; dot?: string };

/**
 * The catalogue switcher (All brands / VESLA / Wonderwud / General) as one segmented rail: the active fill glides to the
 * tapped segment at once (optimistic, before the server answers) and settles without overshoot. On a phone the rail scrolls
 * sideways when the four labels do not fit, and keeps the active segment centred on load and whenever the brand changes.
 */
export function BrandSwitcher({ items, current }: { items: BrandSwitcherItem[]; current: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState(current);
  useEffect(() => setPicked(current), [current]);
  useScrollFade(box);

  useEffect(() => {
    const strip = box.current;
    const active = strip?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!strip || !active || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollTo({ left: active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2 }); // sideways only; the page never moves
  }, [current]);

  return (
    <div ref={box} role="group" aria-label="Brand" translate="no" className="scroll-fade-x -mx-4 overflow-x-auto px-4 py-0.5 no-scrollbar md:mx-0 md:px-0">
      <div className="flex w-max items-center gap-0.5 rounded-full border border-line bg-surface p-1 shadow-contact">
        {items.map((v) => {
          const on = picked === v.view;
          return (
            <Link
              key={v.view}
              href={v.href}
              replace
              scroll={false}
              onClick={() => setPicked(v.view)}
              aria-current={current === v.view ? 'true' : undefined}
              className={cn(
                'press-sm hit-44 relative isolate flex h-10 items-center gap-2 rounded-full px-3.5 text-[13px] whitespace-nowrap transition-colors duration-200 sm:px-4 md:h-11 md:px-5 md:text-sm',
                on ? 'font-semibold text-on-primary' : 'font-medium text-ink-2 hover:bg-tint hover:text-ink',
              )}
            >
              {on ? <m.span layoutId="brand-switcher-pill" transition={GLIDE} className="absolute inset-0 -z-10 rounded-full bg-primary shadow-sm" aria-hidden /> : null}
              {/* the official wordmark takes the pill's text colour: ink at rest, white under the gliding fill */}
              {hasWordmark(v.view) ? (
                <BrandWordmark brand={v.view} height={v.view === 'WESTLA' ? '11px' : '13px'} />
              ) : v.view === 'GENERAL' ? (
                // General: its own display face. All brands: the Cormorant title face of "Catalogue". Sized up, both faces run small at 13px.
                <span className="face-general text-[15px] leading-none font-bold md:text-base">{v.label}</span>
              ) : (
                <span className="font-display text-base leading-none font-semibold md:text-[17px]">{v.label}</span>
              )}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
