'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { BRAND_VIEW_HERO, BRAND_VIEW_LABEL, BRAND_VIEW_STAGE, HERO_TOPBAR_PX, clampBannerDelay, focalPosition, heroFrameVars, themeForView, type BrandView } from '@/lib/catalogue-shared';
import type { HeroSlide } from '@/lib/catalogue';
import { cn } from '@/lib/utils';

const exploreHref = (view: BrandView) => `/catalogue?brand=${view}`;

/** The one control on the hero media on phones. From 768px the same link sits in the bar under the stage. */
function ExplorePill({ view, className, label = 'Explore', solid = false }: { view: BrandView; className?: string; label?: string; solid?: boolean }) {
  return (
    <Link
      href={exploreHref(view)}
      className={cn(
        'press group/pill pointer-events-auto inline-flex h-11 items-center rounded-full px-5 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2',
        solid
          ? 'bg-primary text-on-primary hover:bg-primary-hover focus-visible:outline-primary'
          : 'glass-scrim text-on-scrim hover:bg-scrim/75 focus-visible:outline-on-scrim',
        className,
      )}
    >
      {label} <span className="sr-only">{BRAND_VIEW_LABEL[view]}</span>
      {solid ? <ArrowRight className="ml-1.5 size-3.5 transition-transform duration-200 group-hover/pill:translate-x-0.5 motion-reduce:transition-none" aria-hidden /> : null}
    </Link>
  );
}

/** The one luminous call to action on the desktop stage (1280px and up). Phones and tablets keep `ExplorePill`. */
function StageCta({ view, className }: { view: BrandView; className?: string }) {
  return (
    <Link
      href={exploreHref(view)}
      data-cursor="explore"
      className={cn(
        'press-sm hero-rise group/cta pointer-events-auto inline-flex h-12 items-center gap-2 rounded-full bg-on-scrim px-7 text-sm font-semibold text-scrim shadow-float hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-scrim',
        className,
      )}
    >
      Explore collection <span className="sr-only">{BRAND_VIEW_LABEL[view]}</span>
      <ArrowRight className="size-4 transition-transform duration-200 ease-[var(--ease-arch)] group-hover/cta:translate-x-1 motion-reduce:transition-none" aria-hidden />
    </Link>
  );
}

/**
 * Home hero. With banners: the carousel below. Without: the brand's name set large in its own palette. Another pool's photo,
 * or a stock one, never stands in.
 */
export function HomeHero({ view, slides, delayMs = 4500 }: { view: BrandView; slides: HeroSlide[]; delayMs?: number }) {
  if (slides.length) return <HeroCarousel view={view} slides={slides} delayMs={delayMs} />;
  const copy = BRAND_VIEW_HERO[view];
  const name = view === 'BOTH' ? 'INDFURN' : BRAND_VIEW_LABEL[view];
  return (
    <section
      aria-labelledby="hero-h"
      data-brand-theme={themeForView(view)}
      className="relative flex min-h-[240px] flex-col justify-between gap-8 overflow-hidden rounded-gallery bg-primary p-6 text-on-primary md:min-h-[300px] md:p-10 xl:min-h-[420px] xl:p-14"
    >
      <div className="flex flex-col gap-3">
        <h1 id="hero-h" className="flex flex-col gap-3">
          <span
            translate="no"
            className={cn(
              'leading-[0.95] break-words',
              view === 'BOTH' ? 'font-wordmark text-[34px] md:text-[54px] xl:text-[72px]' : 'font-display text-[52px] font-semibold md:text-[76px] xl:text-[104px]',
              view === 'WESTLA' && 'tracking-[0.2em] uppercase',
            )}
          >
            {name}
          </span>
          <span className="max-w-md text-[15px] font-medium text-balance md:text-lg">{copy.tagline ?? copy.headline}</span>
        </h1>
      </div>
      <ExplorePill view={view} className="self-end" />
    </section>
  );
}

/**
 * Banner carousel: images and muted looping videos, mixed per view.
 * The stage has one fixed shape per screen size (`heroFrame`: phone 4/3, tablet 16/9 through CSS variables; desktop is the whole
 * screen under the top bar), whatever the photos are, so nothing is measured in the browser and Home never shifts. Every slide
 * fills it with object-fit: cover around its saved focal point. Phones get dots and a glass Explore pill on the media; from 768px
 * a slim bar under the stage holds the brand name and the Explore link, with a hairline of progress along its top edge.
 * From 1280px the hero is a full-screen stage (the page breaks it out to the screen's edges): slides dissolve, a photo settles
 * from 1.03 to 1, the copy sits in the lower-left third on a feathered scrim, and the bar is replaced by a frosted glass
 * capsule (previous, 01 / 04, next, a 2px progress rail) for mice and trackpads, bottom-right, plus a scroll cue. Everything on
 * the stage keeps 128px clear of the floor so it never meets the floating dock. Touch screens of any width swipe and never see arrows.
 * Images advance every `delayMs`. A video plays to its end and then advances (a single video loops). Only the slide on screen
 * plays, and nothing plays while the hero is scrolled away, the tab is hidden or the person asked for reduced motion (then the
 * poster still shows). Touch, drag and hover pause auto-advance.
 */
function HeroCarousel({ view, slides, delayMs }: { view: BrandView; slides: HeroSlide[]; delayMs: number }) {
  const total = slides.length;
  const frameVars = heroFrameVars() as React.CSSProperties;
  const safeDelay = clampBannerDelay(delayMs);
  const name = view === 'BOTH' ? 'INDFURN' : BRAND_VIEW_LABEL[view];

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
  const [sbw, setSbw] = useState(0);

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
    const measure = () => setSbw(Math.max(0, window.innerWidth - document.documentElement.clientWidth));
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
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

  const alt = (i: number) => `${BRAND_VIEW_LABEL[view]} showcase slide ${i + 1}`;

  const stageCopy = BRAND_VIEW_STAGE[view];
  // A clip carries its own lettering: the desktop headline steps aside and the scrim lightens (see globals.css `hero-scrim-video`).
  const stageIsVideo = slides[current]?.kind === 'video';
  // The page's own left and right edge, so the copy lines up with the cards below. The hero is `100vw` wide and a classic scrollbar
  // (`sbw`, 0 for overlay scrollbars) pushes the page's centre half of it to the left, so the first term adds that half back.
  const stageGutter = 'max(calc(3rem + var(--sbw, 0px) / 2), calc(50% - 720px + 3rem))';
  const scrollBelow = () => {
    const el = sectionRef.current;
    if (!el) return;
    window.scrollTo({ top: el.getBoundingClientRect().bottom + window.scrollY - HERO_TOPBAR_PX, behavior: reducedMotion ? 'auto' : 'smooth' });
  };

  // One progress line, drawn under the stage from 768px and inside the desktop capsule from 1280px.
  const progressFill = (fill: string) =>
    total > 1 ? (
      currentIsVideo ? (
        <span style={{ transform: `scaleX(${videoProgress})` }} className={cn('block size-full origin-left transition-transform duration-300 ease-linear', fill)} />
      ) : (
        <span
          key={`${current}-${interactionTick}-${safeDelay}`}
          style={
            reducedMotion
              ? undefined
              : {
                  animationName: 'hero-progress',
                  animationDuration: `${safeDelay}ms`,
                  animationTimingFunction: 'linear',
                  animationFillMode: 'forwards',
                  animationPlayState: paused ? 'paused' : 'running',
                }
          }
          className={cn('block size-full origin-left', fill)}
        />
      )
    ) : null;

  return (
    <section
      ref={sectionRef}
      aria-label={`${name} showcase`}
      aria-roledescription="carousel"
      style={{ '--sbw': `${sbw}px` } as React.CSSProperties}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onKeyDown={(e) => {
        if (total <= 1) return;
        if (e.key === 'ArrowLeft') goTo(current - 1);
        else if (e.key === 'ArrowRight') goTo(current + 1);
      }}
      className="relative flex flex-col overflow-hidden rounded-gallery border border-line bg-surface xl:h-[calc(100svh-3.5625rem)] xl:min-h-[640px] xl:rounded-none xl:border-0"
    >
      {/* The stage: one fixed shape per screen size (see heroFrame); from 1280px it fills the section, which is the screen under the top bar */}
      <div
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={endTouch}
        onTouchCancel={endTouch}
        style={frameVars}
        className="relative w-full touch-pan-y overflow-hidden bg-tint select-none [aspect-ratio:var(--hero-ar-phone)] max-h-[var(--hero-max-phone)] min-h-[var(--hero-min-phone)] md:[aspect-ratio:var(--hero-ar-tablet)] md:max-h-[var(--hero-max-tablet)] md:min-h-[var(--hero-min-tablet)] xl:max-h-none xl:min-h-0 xl:flex-1 xl:[aspect-ratio:auto]"
      >
        <div
          style={{ '--track-x': `calc(-${current * 100}% + ${dragOffset}px)`, '--dwell': `${safeDelay + 900}ms` } as React.CSSProperties}
          className={cn(
            'absolute inset-0 flex will-change-transform [transform:translate3d(var(--track-x),0,0)] xl:[transform:none]',
            draggingX ? 'transition-none' : 'transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
          )}
        >
          {slides.map((slide, i) => (
            <div key={`${slide.url}-${i}`} data-active={i === current} className="hero-slide relative h-full w-full shrink-0 overflow-hidden">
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
                  className="hero-settle size-full object-cover"
                />
              )}
            </div>
          ))}
        </div>

        {/* Phones only: dots bottom-left, Explore bottom-right. From 768px the bar below carries both jobs. */}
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
          <ExplorePill view={view} />
        </div>

        {/* Desktop stage (1280px and up). Two scrims, feathered into the lower corners (the video one is lighter), then the copy
            in the lower-left third, 128px clear of the floor so the floating dock never meets it. */}
        <div aria-hidden className={cn('hero-scrim pointer-events-none absolute inset-0 z-[5] hidden transition-opacity duration-[900ms] ease-[var(--ease-arch)] xl:block', stageIsVideo ? 'opacity-0' : 'opacity-100')} />
        <div aria-hidden className={cn('hero-scrim-video pointer-events-none absolute inset-0 z-[5] hidden transition-opacity duration-[900ms] ease-[var(--ease-arch)] xl:block', stageIsVideo ? 'opacity-100' : 'opacity-0')} />

        <div style={{ paddingLeft: stageGutter }} className="pointer-events-none absolute inset-x-0 bottom-0 z-10 hidden pb-32 xl:block">
          <div className="flex max-w-[560px] flex-col items-start gap-5 text-on-scrim">
            <div key={`copy-${current}`} className="flex flex-col items-start gap-5">
              <p aria-hidden style={{ '--d': '70ms' } as React.CSSProperties} className="hero-rise hero-copy-shadow flex items-center gap-3 text-[11px] font-medium tracking-[0.28em] uppercase">
                <span className="h-px w-6 bg-on-scrim/80" />
                {stageCopy.brand}
                <span className="size-1 rounded-full bg-gold" />
                {stageCopy.kind}
              </p>
              {stageIsVideo ? null : (
                <p
                  translate="no"
                  className="hero-rise hero-copy-shadow font-display text-[clamp(3rem,5.2vw,5.5rem)] leading-[0.94] font-medium tracking-[-0.02em] text-balance"
                >
                  {stageCopy.headline}
                </p>
              )}
            </div>
            <StageCta view={view} className="mt-1 [--d:130ms]" />
          </div>
        </div>

        {/* Quiet scroll cue, bottom centre and above the dock: a hairline that breathes, then the content below. */}
        <button
          type="button"
          aria-label="Scroll to the content below"
          onClick={scrollBelow}
          data-cursor="explore"
          className="absolute bottom-[7.75rem] left-1/2 z-10 hidden -translate-x-1/2 flex-col items-center gap-2 rounded-full px-3 py-1 text-on-scrim focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-scrim xl:flex"
        >
          <span aria-hidden className="hero-copy-shadow text-[9px] font-medium tracking-[0.26em] uppercase">
            Scroll
          </span>
          <span aria-hidden className="hero-cue-line block h-7 w-px bg-on-scrim" />
        </button>

        {/* Desktop with a mouse or trackpad only (1280px and up, hover and fine pointer): frosted glass capsule, bottom-right.
            Touch screens of any width, iPad Pro included, swipe instead and never see it. */}
        {total > 1 ? (
          <div
            role="group"
            aria-label="Slide controls"
            style={{ right: stageGutter }}
            className="absolute bottom-32 z-20 hidden rounded-full shadow-float [@media(min-width:1280px)_and_(hover:hover)_and_(pointer:fine)]:block"
          >
            <div className="glass-scrim flex flex-col rounded-full p-0.5 pb-2 text-on-scrim backdrop-blur-xl">
              <div className="flex items-center">
                <button
                  type="button"
                  aria-label="Previous slide"
                  onClick={() => goTo(current - 1)}
                  className="flex size-11 items-center justify-center rounded-full transition-[background-color,scale] duration-200 ease-[var(--ease-out)] hover:bg-on-scrim/15 active:scale-95 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-on-scrim motion-reduce:transition-none"
                >
                  <ChevronLeft className="size-5" aria-hidden />
                </button>
                <span aria-hidden className="h-5 w-px bg-on-scrim/25" />
                <span className="min-w-[4.25rem] px-2 text-center text-xs font-semibold tabular-nums">
                  {String(current + 1).padStart(2, '0')} / {String(total).padStart(2, '0')}
                </span>
                <span aria-hidden className="h-5 w-px bg-on-scrim/25" />
                <button
                  type="button"
                  aria-label="Next slide"
                  onClick={() => goTo(current + 1)}
                  className="flex size-11 items-center justify-center rounded-full transition-[background-color,scale] duration-200 ease-[var(--ease-out)] hover:bg-on-scrim/15 active:scale-95 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-on-scrim motion-reduce:transition-none"
                >
                  <ChevronRight className="size-5" aria-hidden />
                </button>
              </div>
              {/* 2px rail on the glass itself, so it keeps its contrast over any photo */}
              <span aria-hidden className="mx-4 mt-0.5 block h-0.5 overflow-hidden rounded-full bg-on-scrim/30">
                {progressFill('bg-on-scrim')}
              </span>
            </div>
          </div>
        ) : null}
      </div>

      {/* Bar under the stage from 768px to 1279px (the desktop stage carries its own copy and controls). On phones only the heading stays, for screen readers. */}
      <div className="contents md:relative md:flex md:items-center md:justify-between md:gap-4 md:border-t md:border-line md:bg-surface md:py-2 md:pr-3 md:pl-6 xl:contents">
        {total > 1 ? (
          <span aria-hidden className="absolute inset-x-0 -top-px hidden h-0.5 overflow-hidden bg-line md:block xl:hidden">
            {progressFill('bg-primary')}
          </span>
        ) : null}
        <h1 translate="no" className="sr-only min-w-0 font-display font-semibold tracking-[-0.01em] text-ink md:not-sr-only md:truncate md:text-[22px] md:leading-none xl:sr-only">
          {name}
        </h1>
        <ExplorePill view={view} label="Explore collection" solid className="hidden shrink-0 md:inline-flex xl:hidden" />
      </div>
    </section>
  );
}
