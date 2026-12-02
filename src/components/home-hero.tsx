'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { BRAND_VIEW_HERO, BRAND_VIEW_LABEL, clampBannerDelay, focalPosition, heroFrame, type BrandView } from '@/lib/catalogue-shared';
import type { HeroSlide } from '@/lib/catalogue';
import { cn } from '@/lib/utils';

const VIEW_SUBTITLE: Record<BrandView, string> = {
  WESTLA: 'Sculpted proportions and architectural finishes curated for modern interiors.',
  WONDERWOOD: 'Warm timber grain and organic silhouettes crafted for enduring spaces.',
  BOTH: 'Curated seating, tables, and signature silhouettes across our showroom range.',
  GENERAL: 'Versatile commercial and hospitality pieces selected for everyday spaces.',
};

/**
 * Adaptive luxury showroom hero carousel.
 * The frame takes its shape from the first slide (see `heroFrame`), through CSS variables, so nothing is measured in the browser.
 * - Phone (< 768px): full-width frame, copy over a bottom scrim, swipe.
 * - Tablet (768 to 1279px): full-width frame with a slim copy bar below it.
 * - Desktop (1280px+): 5/7 split with slide counter and prev/next buttons.
 * Auto-advances every `delayMs`, pausing cleanly on touch/drag, hover, hidden tab, or `prefers-reduced-motion`.
 */
export function HomeHero({
  view,
  slides,
  delayMs = 4500,
  isCustom = false,
  href,
}: {
  view: BrandView;
  slides: HeroSlide[];
  delayMs?: number;
  isCustom?: boolean;
  href: string;
}) {
  const total = slides.length;
  const first = slides[0] ?? null;
  const frameVars = {
    '--hero-ar-phone': heroFrame(first, 'phone').aspect,
    '--hero-ar-tablet': heroFrame(first, 'tablet').aspect,
    '--hero-ar-desktop': heroFrame(first, 'desktop').aspect,
  } as React.CSSProperties;
  const safeDelay = clampBannerDelay(delayMs);
  const copy = BRAND_VIEW_HERO[view];
  const isVesla = view === 'WESTLA';
  const isWonderwud = view === 'WONDERWOOD';

  const [activeIndex, setActiveIndex] = useState(0);
  const [interactionTick, setInteractionTick] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [touching, setTouching] = useState(false);
  const [draggingX, setDraggingX] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const [hiddenTab, setHiddenTab] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const axisRef = useRef<'x' | 'y' | null>(null);
  const dragOffsetRef = useRef(0);

  // Keep activeIndex valid if slides length shrinks (e.g., navigation or banner edit).
  const current = activeIndex >= total ? 0 : activeIndex;

  useEffect(() => {
    const onVisibility = () => setHiddenTab(document.visibilityState === 'hidden');
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const paused = hovered || touching || hiddenTab || reducedMotion || total <= 1;

  useEffect(() => {
    if (paused) return;
    const t = window.setTimeout(() => {
      setActiveIndex((prev) => (prev + 1) % total);
    }, safeDelay);
    return () => window.clearTimeout(t);
  }, [current, interactionTick, paused, safeDelay, total]);

  const goTo = useCallback(
    (index: number) => {
      if (total <= 1) return;
      const wrapped = ((index % total) + total) % total;
      setActiveIndex(wrapped);
      setInteractionTick((k) => k + 1);
    },
    [total],
  );

  const onTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (total <= 1 || e.touches.length !== 1) return;
    const touch = e.touches[0];
    startXRef.current = touch.clientX;
    startYRef.current = touch.clientY;
    axisRef.current = null;
    dragOffsetRef.current = 0;
    setTouching(true);
    setDraggingX(false);
    setDragOffset(0);
  };

  const onTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!touching || total <= 1 || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - startXRef.current;
    const dy = touch.clientY - startYRef.current;

    if (!axisRef.current) {
      if (Math.abs(dx) > Math.abs(dy) + 6) {
        axisRef.current = 'x';
        setDraggingX(true);
      } else if (Math.abs(dy) > 8) {
        axisRef.current = 'y';
      }
    }

    if (axisRef.current === 'x') {
      dragOffsetRef.current = dx;
      setDragOffset(dx);
    }
  };

  const endTouch = () => {
    if (!touching) return;
    const finalDx = dragOffsetRef.current;
    const wasHorizontal = axisRef.current === 'x';
    axisRef.current = null;
    dragOffsetRef.current = 0;
    setTouching(false);
    setDraggingX(false);
    setDragOffset(0);

    if (wasHorizontal && Math.abs(finalDx) > 40) {
      goTo(finalDx < 0 ? current + 1 : current - 1);
    } else {
      setInteractionTick((k) => k + 1);
    }
  };

  const slideLabel = `${String(current + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;

  return (
    <section
      aria-labelledby="hero-h"
      aria-roledescription="carousel"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onKeyDown={(e) => {
        if (total <= 1) return;
        if (e.key === 'ArrowLeft') goTo(current - 1);
        else if (e.key === 'ArrowRight') goTo(current + 1);
      }}
      className="relative flex flex-col overflow-hidden rounded-[24px] border border-line bg-surface md:rounded-[28px] xl:grid xl:grid-cols-12"
    >
      {/* Carousel visual: its own aspect ratio per screen size; the 7-column stage from 1280px */}
      <div
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={endTouch}
        onTouchCancel={endTouch}
        style={frameVars}
        className="relative [aspect-ratio:var(--hero-ar-phone)] max-h-[68vh] min-h-[240px] w-full touch-pan-y overflow-hidden bg-tint select-none md:[aspect-ratio:var(--hero-ar-tablet)] md:max-h-[56vh] md:min-h-[280px] xl:order-2 xl:col-span-7 xl:[aspect-ratio:var(--hero-ar-desktop)] xl:max-h-[520px] xl:min-h-[420px] xl:self-stretch"
      >
        <div
          style={{ transform: `translate3d(calc(-${current * 100}% + ${dragOffset}px), 0, 0)` }}
          className={cn(
            'absolute inset-0 flex will-change-transform',
            draggingX ? 'transition-none' : 'transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]',
          )}
        >
          {slides.map((slide, i) => (
            <div key={`${slide.url}-${i}`} className="relative h-full w-full shrink-0 overflow-hidden">
              <img
                src={slide.url}
                alt={`${BRAND_VIEW_LABEL[view]} showcase slide ${i + 1}`}
                width={slide.w}
                height={slide.h}
                style={{ objectPosition: focalPosition(slide) }}
                draggable={false}
                loading={i === 0 ? 'eager' : 'lazy'}
                decoding="async"
                fetchPriority={i === 0 ? 'high' : 'auto'}
                className={cn('size-full object-cover', !isCustom && 'xl:object-contain xl:p-3')}
              />
            </div>
          ))}
        </div>

        {/* Phone only: bottom scrim under the overlaid copy */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[42%] bg-gradient-to-t from-scrim/88 via-scrim/38 to-transparent md:hidden"
        />

        {/* Hairline story progress bars across the bottom of the visual */}
        {total > 1 ? (
          <div
            role="tablist"
            aria-label="Hero slides"
            className="absolute inset-x-4 bottom-0 z-20 flex items-center gap-1.5 sm:inset-x-6 sm:bottom-1"
          >
            {slides.map((_, i) => {
              const completed = i < current;
              const isCurrent = i === current;
              return (
                <button
                  key={i}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  aria-label={`Show slide ${i + 1} of ${total}`}
                  onClick={() => goTo(i)}
                  className="group flex h-8 flex-1 items-center focus-visible:outline-none"
                >
                  <span className="relative block h-[2.5px] w-full overflow-hidden rounded-full bg-on-scrim/30 transition-colors group-hover:bg-on-scrim/50 md:bg-ink/20 md:group-hover:bg-ink/35">
                    {completed ? (
                      <span className="block size-full rounded-full bg-gold" />
                    ) : isCurrent ? (
                      <span
                        key={`${current}-${interactionTick}-${safeDelay}`}
                        style={
                          reducedMotion
                            ? undefined
                            : {
                                transformOrigin: 'left center',
                                animationName: 'hero-progress',
                                animationDuration: `${safeDelay}ms`,
                                animationTimingFunction: 'linear',
                                animationFillMode: 'forwards',
                                animationPlayState: paused ? 'paused' : 'running',
                              }
                        }
                        className="block size-full rounded-full bg-gold"
                      />
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Copy: over the photo on phones, a slim bar under it on tablets, the left column on desktop */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col items-start gap-3 p-5 pb-8 sm:p-6 sm:pb-9 md:pointer-events-auto md:static md:flex-row md:items-center md:justify-between md:gap-6 md:border-t md:border-line md:bg-surface md:px-6 md:py-5 xl:order-1 xl:col-span-5 xl:flex-col xl:items-start xl:justify-start xl:gap-5 xl:border-t-0 xl:border-r xl:p-10">
        <div className="flex min-w-0 flex-col items-start gap-2.5 md:gap-2 xl:gap-4">
          <span
            translate="no"
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold tracking-[0.02em]',
              isWonderwud
                ? 'border border-gold/25 bg-gold-soft text-gold-ink shadow-sm'
                : isVesla
                  ? 'border border-primary/25 bg-accent-soft text-primary shadow-sm'
                  : 'bg-scrim/55 text-on-scrim backdrop-blur-sm md:border md:border-line md:bg-tint md:text-ink-2',
            )}
          >
            {isWonderwud ? <span className="size-1.5 rounded-full bg-gold" aria-hidden /> : null}
            {isVesla ? <span className="size-1.5 rounded-full bg-primary" aria-hidden /> : null}
            {BRAND_VIEW_LABEL[view]}
            {isWonderwud ? ' · Natural character' : copy.tagline ? ` · ${copy.tagline}` : ''}
          </span>

          <h1
            id="hero-h"
            className="reveal font-display text-2xl leading-[1.06] font-bold tracking-[-0.03em] text-balance text-on-scrim sm:text-3xl md:text-[28px] md:text-ink xl:text-[38px]"
          >
            {copy.headline}
          </h1>

          <p className="hidden max-w-[36ch] text-sm leading-relaxed text-muted xl:block">{VIEW_SUBTITLE[view]}</p>
        </div>

        <div className="flex shrink-0 items-center gap-4 xl:w-full xl:flex-1 xl:flex-col xl:items-start xl:justify-between">
          <Link
            href={href}
            className="press group pointer-events-auto inline-flex h-11 shrink-0 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-on-primary shadow-sm hover:bg-primary-hover hover:ring-1 hover:ring-gold/50"
          >
            Explore collection <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-gold" aria-hidden />
          </Link>

          {/* Slide counter + prev/next (tablet and desktop) */}
          <div className="hidden items-center gap-3 md:flex xl:w-full xl:justify-between xl:border-t xl:border-line xl:pt-5">
          <span aria-live="polite" className="text-xs font-semibold tracking-[0.12em] text-muted tabular-nums">
            {slideLabel}
          </span>
          {total > 1 ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Previous slide"
                onClick={() => goTo(current - 1)}
                className="press flex size-11 items-center justify-center rounded-full border border-line bg-surface text-ink transition-colors hover:bg-tint"
              >
                <ArrowLeft className="size-4" strokeWidth={1.7} />
              </button>
              <button
                type="button"
                aria-label="Next slide"
                onClick={() => goTo(current + 1)}
                className="press flex size-11 items-center justify-center rounded-full border border-line bg-surface text-ink transition-colors hover:bg-tint"
              >
                <ArrowRight className="size-4" strokeWidth={1.7} />
              </button>
            </div>
          ) : null}
        </div>
      </div>
      </div>
    </section>
  );
}
