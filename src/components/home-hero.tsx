'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { BRAND_VIEW_HERO, BRAND_VIEW_LABEL, clampBannerDelay, DEFAULT_PUBLIC_SLIDES, type BrandView } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

const VIEW_SUBTITLE: Record<BrandView, string> = {
  WESTLA: 'Sculpted proportions and architectural finishes curated for modern interiors.',
  WONDERWOOD: 'Warm timber grain and organic silhouettes crafted for enduring spaces.',
  BOTH: 'Curated seating, tables, and signature silhouettes across our showroom range.',
  GENERAL: 'Versatile commercial and hospitality pieces selected for everyday spaces.',
};

/**
 * Adaptive luxury showroom hero carousel.
 * - Mobile (`< md`): full 4:5 portrait framing with bottom-only gradient scrim and swipe gesture support.
 * - Desktop (`md:`+): 5/7 split editorial showcase with slide counter, prev/next buttons, and hairline story bars.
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
  slides: string[];
  delayMs?: number;
  isCustom?: boolean;
  href: string;
}) {
  const safeSlides = slides.length > 0 ? slides : DEFAULT_PUBLIC_SLIDES.map((p) => encodeURI(p));
  const total = safeSlides.length;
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
      className={cn(
        'relative overflow-hidden rounded-[24px] border border-line bg-surface md:grid md:min-h-[420px] md:grid-cols-12 md:rounded-[28px] lg:min-h-[460px]',
      )}
    >
      {/* Carousel visual: Mobile 4:5 portrait edge-to-edge; Desktop 7-col gallery stage */}
      <div
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={endTouch}
        onTouchCancel={endTouch}
        className="relative aspect-[4/5] max-h-[68vh] w-full touch-pan-y overflow-hidden bg-tint select-none md:order-2 md:col-span-7 md:aspect-auto md:max-h-none md:min-h-[420px] lg:min-h-[460px]"
      >
        <div
          style={{ transform: `translate3d(calc(-${current * 100}% + ${dragOffset}px), 0, 0)` }}
          className={cn(
            'flex h-full will-change-transform',
            draggingX ? 'transition-none' : 'transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]',
          )}
        >
          {safeSlides.map((src, i) => (
            <div key={`${src}-${i}`} className="relative h-full w-full shrink-0 overflow-hidden">
              <img
                src={src}
                alt={`${BRAND_VIEW_LABEL[view]} showcase slide ${i + 1}`}
                width={1400}
                height={1000}
                draggable={false}
                loading={i === 0 ? 'eager' : 'lazy'}
                decoding="async"
                fetchPriority={i === 0 ? 'high' : 'auto'}
                className={cn(
                  'size-full object-cover object-center',
                  !isCustom && 'md:object-contain md:p-2 lg:p-3',
                )}
              />
            </div>
          ))}
        </div>

        {/* Mobile-only bottom 35% gradient scrim so the chair remains unobstructed */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[42%] bg-gradient-to-t from-[#131210]/88 via-[#131210]/38 to-transparent md:hidden"
        />

        {/* Hairline story progress bars across the bottom of the visual */}
        {total > 1 ? (
          <div
            role="tablist"
            aria-label="Hero slides"
            className="absolute inset-x-4 bottom-2 z-20 flex items-center gap-1.5 sm:inset-x-6 sm:bottom-3"
          >
            {safeSlides.map((_, i) => {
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
                  className="group flex flex-1 items-center py-2 focus-visible:outline-none"
                >
                  <span className="relative block h-[2.5px] w-full overflow-hidden rounded-full bg-[#faf5f0]/30 transition-colors group-hover:bg-[#faf5f0]/50 md:bg-ink/20 md:group-hover:bg-ink/35">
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

      {/* Editorial copy: Mobile bottom scrim overlay; Desktop left 5-column panel */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col justify-end p-5 pb-8 sm:p-6 sm:pb-9 md:pointer-events-auto md:static md:order-1 md:col-span-5 md:justify-between md:border-r md:border-line md:bg-surface md:p-8 lg:p-10">
        <div className="flex flex-col items-start gap-2.5 md:gap-4">
          <span
            translate="no"
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold tracking-[0.14em] uppercase',
              isWonderwud
                ? 'border border-gold/25 bg-gold-soft text-gold-ink shadow-sm'
                : isVesla
                  ? 'border border-primary/25 bg-accent-soft text-primary shadow-sm'
                  : 'bg-[#131210]/55 text-[#efece6] backdrop-blur-sm md:border md:border-line md:bg-tint md:text-ink-2',
            )}
          >
            {isWonderwud ? <span className="size-1.5 rounded-full bg-gold" aria-hidden /> : null}
            {isVesla ? <span className="size-1.5 rounded-full bg-primary" aria-hidden /> : null}
            {BRAND_VIEW_LABEL[view]}
            {isWonderwud ? ' · Natural character' : copy.tagline ? ` · ${copy.tagline}` : ''}
          </span>

          <h1
            id="hero-h"
            className="font-display text-2xl leading-[1.06] font-bold tracking-[-0.03em] text-[#f5f2ec] sm:text-3xl md:text-ink lg:text-[38px]"
          >
            {copy.headline}
          </h1>

          <p className="hidden max-w-[36ch] text-sm leading-relaxed text-muted md:block">{VIEW_SUBTITLE[view]}</p>

          <Link
            href={href}
            className="group pointer-events-auto mt-1 inline-flex h-10 shrink-0 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-on-primary shadow-sm transition-all hover:bg-primary-hover hover:ring-1 hover:ring-gold/50 md:mt-2"
          >
            Explore collection <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-gold" aria-hidden />
          </Link>
        </div>

        {/* Desktop slide counter + circular prev/next navigation */}
        <div className="hidden items-center justify-between gap-4 border-t border-line pt-5 md:flex">
          <span aria-live="polite" className="text-xs font-semibold tracking-[0.12em] text-muted tabular-nums">
            {slideLabel}
          </span>
          {total > 1 ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Previous slide"
                onClick={() => goTo(current - 1)}
                className="flex size-10 items-center justify-center rounded-full border border-line bg-surface text-ink transition-colors hover:bg-tint"
              >
                <ArrowLeft className="size-4" strokeWidth={1.7} />
              </button>
              <button
                type="button"
                aria-label="Next slide"
                onClick={() => goTo(current + 1)}
                className="flex size-10 items-center justify-center rounded-full border border-line bg-surface text-ink transition-colors hover:bg-tint"
              >
                <ArrowRight className="size-4" strokeWidth={1.7} />
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
