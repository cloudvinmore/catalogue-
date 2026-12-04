'use client';

import { useState } from 'react';
import { focalPosition, heroFrame, type HeroBreakpoint } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';
import type { BannerSlideItem } from './banner-manager';

/** A typical screen for each size: the hero's width there and its height limits in pixels (68vh, 56vh, 520px). */
const SCREENS: { bp: HeroBreakpoint; label: string; width: number; maxPx: number; preview: string }[] = [
  { bp: 'phone', label: 'Phone', width: 343, maxPx: 552, preview: 'max-w-[260px]' },
  { bp: 'tablet', label: 'Tablet', width: 704, maxPx: 573, preview: 'max-w-full' },
  { bp: 'desktop', label: 'Desktop', width: 525, maxPx: 520, preview: 'max-w-[420px]' },
];
const clamp = (n: number) => Math.min(100, Math.max(0, Math.round(n)));
const STEP = 5;

/**
 * How the selected slide is cropped on each screen, with the safe area, and the focal point: tap (or use the arrow keys) to say
 * which part must stay in view. The frame shape follows the first slide, as on Home.
 */
export function BannerPreview({
  first,
  slide,
  label,
  onFocus,
}: {
  first: BannerSlideItem;
  slide: BannerSlideItem;
  label: string;
  onFocus: (path: string, fx: number, fy: number) => void;
}) {
  const [bp, setBp] = useState<HeroBreakpoint>('phone');
  const screen = SCREENS.find((s) => s.bp === bp)!;
  const frame = heroFrame(first, bp);
  // The height the real page would give this frame, so the crop shown is the crop people see.
  const height = Math.min(screen.maxPx, Math.max(frame.minH, screen.width / frame.aspect));

  return (
    <div className="flex flex-col gap-2.5">
      <div role="radiogroup" aria-label={`${label} preview size`} className="inline-flex self-start rounded-full border border-line bg-surface p-0.5">
        {SCREENS.map((s) => (
          <button
            key={s.bp}
            type="button"
            role="radio"
            aria-checked={bp === s.bp}
            onClick={() => setBp(s.bp)}
            className={cn('h-11 rounded-full px-4 text-xs font-semibold', bp === s.bp ? 'bg-primary text-on-primary' : 'text-ink-2 hover:text-ink')}
          >
            {s.label}
          </button>
        ))}
      </div>

      <button
        type="button"
        aria-label={`Focal point ${slide.fx}% across, ${slide.fy}% down. Tap the photo, or use the arrow keys, to move it.`}
        onClick={(e) => {
          if (e.detail === 0) return; // keyboard "click": arrows move the point instead
          const r = e.currentTarget.getBoundingClientRect();
          onFocus(slide.path, clamp(((e.clientX - r.left) / r.width) * 100), clamp(((e.clientY - r.top) / r.height) * 100));
        }}
        onKeyDown={(e) => {
          const move = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }[e.key];
          if (!move) return;
          e.preventDefault();
          onFocus(slide.path, clamp(slide.fx + move[0]), clamp(slide.fy + move[1]));
        }}
        style={{ aspectRatio: screen.width / height }}
        className={cn('relative w-full cursor-crosshair touch-manipulation overflow-hidden rounded-panel border border-line bg-tint', screen.preview)}
      >
        {slide.kind === 'video' ? (
          <video
            src={slide.url}
            poster={slide.posterUrl ?? undefined}
            muted
            loop
            autoPlay
            playsInline
            preload="metadata"
            aria-hidden
            className="pointer-events-none size-full object-cover"
            style={{ objectPosition: focalPosition(slide) }}
          />
        ) : (
          <img src={slide.url} alt="" width={slide.w} height={slide.h} draggable={false} className="size-full object-cover" style={{ objectPosition: focalPosition(slide) }} />
        )}
        <span aria-hidden className="pointer-events-none absolute inset-[15%] rounded-field border border-dashed border-line-strong" />
        <span
          aria-hidden
          className="pointer-events-none absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-on-scrim bg-primary shadow-float"
          style={{ left: `${slide.fx}%`, top: `${slide.fy}%` }}
        />
      </button>
      <p className="text-xs text-muted">Tap the part that must stay in view. The dashed box is the safe area.</p>
    </div>
  );
}
