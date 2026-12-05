'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { BRAND_VIEW_HERO, BRAND_VIEW_LABEL, clampBannerDelay, focalPosition, heroFrame, type BrandView } from '@/lib/catalogue-shared';
import type { HeroSlide } from '@/lib/catalogue';
import { cn } from '@/lib/utils';

/**
 * Home hero carousel: images and muted looping videos, mixed per view.
 * The frame takes its shape from the first slide (see `heroFrame`), through CSS variables, so nothing is measured in the browser.
 * - Phone (< 768px): the media is left clear. One glass "Explore collection" pill and the slide dots sit in the bottom corners.
 * - Tablet (768 to 1279px): nothing on top of the media; a slim bar below holds the title, Explore and prev / next.
 * - Desktop (1280px+): 5/7 split, a short headline and Explore on the left.
 * Images advance every `delayMs`. A video plays to its end and then advances (a single video loops). Only the slide on screen
 * plays, and nothing plays while the hero is scrolled away, the tab is hidden or the person asked for reduced motion (then the
 * poster still shows). Touch, drag and hover pause auto-advance.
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

  const [activeIndex, setActiveIndex] = useState(0);
  const [interactionTick, setInteractionTick] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [touching, setTouching] = useState(false);
  const [draggingX, setDraggingX] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const [hiddenTab, setHiddenTab] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [inView, setInView] = useState(true);
  const [videoProgress, setVideoProgress] = useState(0);
  const [brokenVideos, setBrokenVideos] = useState<Set<number>>(() => new Set());

  const sectionRef = useRef<HTMLElement>(null);
  const videoRefs = useRef<(HTMLVideoElement | null)[]>([]);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const axisRef = useRef<'x' | 'y' | null>(null);
  const dragOffsetRef = useRef(0);

  // Keep activeIndex valid if slides length shrinks (e.g., navigation or banner edit).
  const current = activeIndex >= total ? 0 : activeIndex;
  const isVideo = (i: number) => slides[i]?.kind === 'video' && !brokenVideos.has(i);
  const currentIsVideo = isVideo(current);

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

  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting && entry.intersectionRatio > 0.25), { threshold: [0, 0.25, 0.5] });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const canPlay = inView && !hiddenTab && !reducedMotion;
  const interacting = hovered || touching;
  const paused = interacting || hiddenTab || reducedMotion || !inView || total <= 1;

  // Only the slide on screen plays; every other video is paused (and rewound, so it starts cleanly when its turn comes).
  useEffect(() => {
    videoRefs.current.forEach((v, i) => {
      if (!v) return;
      if (i === current && canPlay) {
        void v.play().catch(() => undefined); // autoplay refused (power saving): the poster stays, the timer below takes over
      } else {
        v.pause();
        if (i !== current && v.currentTime > 0) v.currentTime = 0;
      }
    });
  }, [current, canPlay, slides]);

  // Images advance on a timer; a video advances when it ends (see onEnded). A video that will not play falls back to the timer.
  useEffect(() => {
    if (paused || currentIsVideo) return;
    const t = window.setTimeout(() => setActiveIndex((prev) => (prev + 1) % total), safeDelay);
    return () => window.clearTimeout(t);
  }, [current, interactionTick, paused, safeDelay, total, currentIsVideo]);

  const goTo = useCallback(
    (index: number) => {
      if (total <= 1) return;
      const wrapped = ((index % total) + total) % total;
      setActiveIndex(wrapped);
      setVideoProgress(0);
      setInteractionTick((k) => k + 1);
    },
    [total],
  );

  function onVideoEnded(i: number) {
    if (i !== current || total <= 1) return;
    const v = videoRefs.current[i];
    if (interacting && v) {
      v.currentTime = 0; // someone is looking: replay instead of moving on
      void v.play().catch(() => undefined);
      return;
    }
    goTo(current + 1);
  }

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
  const alt = (i: number) => `${BRAND_VIEW_LABEL[view]} showcase slide ${i + 1}`;

  return (
    <section
      ref={sectionRef}
      aria-labelledby="hero-h"
      aria-roledescription="carousel"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onKeyDown={(e) => {
        if (total <= 1) return;
        if (e.key === 'ArrowLeft') goTo(current - 1);
        else if (e.key === 'ArrowRight') goTo(current + 1);
      }}
      className="relative flex flex-col overflow-hidden rounded-gallery border border-line bg-surface md:rounded-gallery xl:grid xl:grid-cols-12"
    >
      {/* Carousel visual: its own aspect ratio per screen size; the 7-column stage from 1280px */}
      <div
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={endTouch}
        onTouchCancel={endTouch}
        style={frameVars}
        className="relative [aspect-ratio:var(--hero-ar-phone)] max-h-[68vh] min-h-[220px] w-full touch-pan-y overflow-hidden bg-tint select-none md:[aspect-ratio:var(--hero-ar-tablet)] md:max-h-[56vh] md:min-h-[280px] xl:order-2 xl:col-span-7 xl:[aspect-ratio:var(--hero-ar-desktop)] xl:max-h-[520px] xl:min-h-[420px] xl:self-stretch"
      >
        <div
          style={{ transform: `translate3d(calc(-${current * 100}% + ${dragOffset}px), 0, 0)` }}
          className={cn(
            'absolute inset-0 flex will-change-transform',
            draggingX ? 'transition-none' : 'transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
          )}
        >
          {slides.map((slide, i) => (
            <div key={`${slide.url}-${i}`} className="relative h-full w-full shrink-0 overflow-hidden">
              {isVideo(i) && !(reducedMotion && slide.posterUrl) ? (
                <video
                  ref={(el) => {
                    videoRefs.current[i] = el;
                  }}
                  src={slide.url}
                  poster={slide.posterUrl ?? undefined}
                  autoPlay={i === 0 && canPlay}
                  muted
                  loop={total <= 1}
                  playsInline
                  preload={i === current ? 'auto' : 'metadata'}
                  aria-label={`${alt(i)} (video)`}
                  disablePictureInPicture
                  onTimeUpdate={(e) => {
                    if (i !== current || total <= 1) return;
                    const v = e.currentTarget;
                    if (v.duration > 0) setVideoProgress(v.currentTime / v.duration);
                  }}
                  onEnded={() => onVideoEnded(i)}
                  onError={() => setBrokenVideos((s) => new Set(s).add(i))}
                  style={{ objectPosition: focalPosition(slide) }}
                  className="h-full w-full object-cover"
                />
              ) : slide.kind === 'video' && !slide.posterUrl ? (
                <div className="size-full bg-tint" role="img" aria-label={alt(i)} />
              ) : (
                <img
                  src={slide.kind === 'video' ? (slide.posterUrl as string) : slide.url}
                  alt={alt(i)}
                  width={slide.w}
                  height={slide.h}
                  style={{ objectPosition: focalPosition(slide) }}
                  draggable={false}
                  loading={i === 0 ? 'eager' : 'lazy'}
                  decoding="async"
                  fetchPriority={i === 0 ? 'high' : 'auto'}
                  className={cn('size-full object-cover', !isCustom && 'xl:object-contain xl:p-3')}
                />
              )}
            </div>
          ))}
        </div>

        {/* Phone only: one glass pill bottom-right, the dots bottom-left. No headline on the media, no scrim. */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end justify-between gap-3 p-3 md:hidden">
          {total > 1 ? (
            <div className="glass-scrim pointer-events-auto flex items-center rounded-full px-1" role="group" aria-label="Hero slides">
              {slides.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={`Show slide ${i + 1} of ${total}`}
                  aria-current={i === current ? 'true' : undefined}
                  onClick={() => goTo(i)}
                  className="flex h-11 w-6 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-on-scrim"
                >
                  <span className={cn('block h-1.5 rounded-full transition-[width,background-color] duration-300 ease-[var(--ease-arch)]', i === current ? 'w-4 bg-on-scrim' : 'w-1.5 bg-on-scrim/75')} />
                </button>
              ))}
            </div>
          ) : (
            <span />
          )}
          <Link
            href={href}
            className="glass-scrim press group pointer-events-auto inline-flex h-11 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold text-on-scrim hover:bg-scrim/75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-scrim"
          >
            Explore collection <ArrowRight className="size-3.5 transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden />
          </Link>
        </div>

        {/* Tablet and desktop: slide progress in a small dark-glass capsule at the foot of the media. The capsule keeps the light
            fill at 4.5:1 against it and 3:1 against the track over any banner, pale or dark (a bare track over a pale photo vanished). */}
        {total > 1 ? (
          <div role="tablist" aria-label="Hero slides" className="glass-scrim absolute bottom-3 left-1/2 z-20 hidden w-44 -translate-x-1/2 items-center gap-1.5 rounded-full px-3 md:flex xl:w-52">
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
                  className="group flex h-8 flex-1 items-center rounded-full focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-on-scrim"
                >
                  <span className="relative block h-[3px] w-full overflow-hidden rounded-full bg-on-scrim/22 transition-colors group-hover:bg-on-scrim/40">
                    {completed ? (
                      <span className="block size-full rounded-full bg-on-scrim" />
                    ) : isCurrent && currentIsVideo ? (
                      <span style={{ transform: `scaleX(${videoProgress})`, transformOrigin: 'left center' }} className="block size-full rounded-full bg-on-scrim transition-transform duration-300 ease-linear" />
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
                        className="block size-full rounded-full bg-on-scrim"
                      />
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Copy: hidden on phones (the heading stays for screen readers); a slim bar on tablets; the left column on desktop */}
      <div className="contents md:flex md:flex-row md:items-center md:justify-between md:gap-5 md:border-t md:border-line md:bg-surface md:px-6 md:py-4 xl:order-1 xl:col-span-5 xl:flex-col xl:items-start xl:justify-between xl:gap-6 xl:border-t-0 xl:border-r xl:p-10">
        <div className="flex min-w-0 flex-col items-start gap-1 xl:gap-3">
          <span translate="no" className="hidden text-xs font-semibold text-muted xl:block">
            {BRAND_VIEW_LABEL[view]}
            {copy.tagline ? ` · ${copy.tagline}` : ''}
          </span>
          <h1 id="hero-h" className="sr-only font-display font-semibold tracking-[-0.015em] text-ink md:not-sr-only md:truncate md:text-[22px] xl:text-[44px] xl:leading-[1.02] xl:font-medium xl:text-balance xl:whitespace-normal">
            {/* Re-keyed per slide: the line rises out of a mask each time the photo changes. */}
            <span key={current} className="mask-reveal block md:truncate xl:whitespace-normal">
              {copy.headline}
            </span>
          </h1>
        </div>

        <div className="hidden shrink-0 items-center gap-3 md:flex xl:w-full xl:flex-col xl:items-start xl:gap-5">
          <Link
            href={href}
            className="press group inline-flex h-11 shrink-0 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-on-primary shadow-sm hover:bg-primary-hover"
          >
            Explore <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden />
          </Link>

          {total > 1 ? (
            <div className="flex items-center gap-3 xl:w-full xl:justify-between xl:border-t xl:border-line xl:pt-5">
              <span aria-live="polite" className="text-xs font-semibold tracking-[0.12em] text-muted tabular-nums">
                {slideLabel}
              </span>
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
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
