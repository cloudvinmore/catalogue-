'use client';

import { useCallback, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useScrollFade } from '@/lib/use-scroll-fade';
import { cn } from '@/lib/utils';

/**
 * A sideways row without a scrollbar: its edges fade while more is hidden there. A finger or trackpad scrolls it; a mouse, which
 * has no other way, gets an arrow on whichever side has more (`data-fade-*` on the rail drives both, so scrolling never renders).
 */
export function ScrollRail({ as: Tag = 'ul', label, className, children }: { as?: 'ul' | 'div'; label?: string; className?: string; children: React.ReactNode }) {
  const rail = useRef<HTMLElement | null>(null);
  useScrollFade(rail);
  const setRail = useCallback((el: HTMLElement | null) => void (rail.current = el), []);
  const go = (dir: 1 | -1) => {
    const el = rail.current;
    if (!el) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: calm ? 'auto' : 'smooth' });
  };
  const arrow =
    'press-sm absolute top-1/2 z-10 hidden size-11 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-surface text-ink shadow-lift [&_svg]:size-5';
  return (
    <div className="group/rail relative min-w-0">
      <Tag ref={setRail} aria-label={label} className={cn('no-scrollbar scroll-fade-x peer/rail overflow-x-auto overscroll-x-contain', className)}>
        {children}
      </Tag>
      <button type="button" tabIndex={-1} aria-hidden onClick={() => go(-1)} className={cn(arrow, 'left-1 [@media(hover:hover)_and_(pointer:fine)]:group-has-[[data-fade-left]]/rail:flex')}>
        <ChevronLeft />
      </button>
      <button type="button" tabIndex={-1} aria-hidden onClick={() => go(1)} className={cn(arrow, 'right-1 [@media(hover:hover)_and_(pointer:fine)]:group-has-[[data-fade-right]]/rail:flex')}>
        <ChevronRight />
      </button>
    </div>
  );
}
