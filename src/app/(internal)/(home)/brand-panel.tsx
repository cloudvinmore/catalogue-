'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { BrandLockBadge } from '@/components/brand-lock-badge';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';
import type { HeroSlide } from '@/lib/catalogue';
import { BRAND_VIEW_HERO, BRAND_VIEW_LABEL, clampBannerDelay, focalPosition, themeForView, type BrandView } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

type Portal = 'BOTH' | 'WESTLA' | 'WONDERWOOD';
const PORTALS: Portal[] = ['BOTH', 'WESTLA', 'WONDERWOOD'];

const STEP_BTN =
  'press-sm flex size-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink transition-colors hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

function CollectionIdentity({ view, size }: { view: BrandView; size: 'compact' | 'editorial' }) {
  const copy = BRAND_VIEW_HERO[view];
  const label = view === 'BOTH' ? 'INDFURN Collection' : BRAND_VIEW_LABEL[view];

  if (size === 'compact') {
    return (
      <div className="flex min-w-0 items-center" aria-hidden="true">
        {hasWordmark(view) ? (
          <BrandWordmark brand={view} className={view === 'WESTLA' ? 'text-ink [--wm-h:14px]' : 'text-ink [--wm-h:17px]'} decorative />
        ) : (
          <span
            translate="no"
            className={cn(
              'truncate leading-none text-ink',
              view === 'GENERAL' ? 'face-general text-[20px] font-bold' : 'font-display text-[22px] font-medium tracking-[-0.01em]',
            )}
          >
            {label}
          </span>
        )}
      </div>
    );
  }

  return (
    <div key={view} className="fade-in flex min-w-0 flex-col items-start gap-3">
      <div aria-hidden="true">
        {hasWordmark(view) ? (
          <BrandWordmark
            brand={view}
            className={view === 'WESTLA' ? 'text-ink [--wm-h:24px] lg:[--wm-h:30px] xl:[--wm-h:34px]' : 'text-ink [--wm-h:29px] lg:[--wm-h:36px] xl:[--wm-h:42px]'}
            decorative
          />
        ) : (
          <span
            translate="no"
            className={cn(
              'block leading-[1.04] break-words text-ink',
              view === 'GENERAL'
                ? 'face-general text-[34px] font-bold lg:text-[42px]'
                : 'font-display text-[32px] font-medium tracking-[-0.01em] lg:text-[40px] xl:text-[46px]',
            )}
          >
            {label}
          </span>
        )}
      </div>
      {copy.tagline ? <p className="max-w-xs text-[15px] leading-snug text-pretty text-ink-2">{copy.tagline}</p> : null}
      <Link
        href={`/catalogue?brand=${view}`}
        className="group/explore mt-1 inline-flex min-h-11 items-center text-sm font-medium text-ink transition-colors hover:text-primary focus-visible:rounded-tag focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
      >
        <span className="border-b border-ink/35 pb-0.5 transition-colors group-hover/explore:border-primary">Explore collection</span>
      </Link>
    </div>
  );
}

/**
 * Single-focus Home Brand Showcase: shows ONE active brand/collection identity at a time (never three competing brand titles
 * stacked together) beside a crisp, full-bleed `object-cover` banner stage with zero blurred side wings.
 * - Unlocked: swipe horizontally, press Left/Right arrows, or step with the quiet prev/next arrows or 3-segment indicator to
 *   switch between All brands, VESLA, and Wonderwud; each view renders ONLY its own slides in its own scoped brand palette.
 * - Locked customer visit: holds its single locked brand with `BrandLockBadge` and no collection switcher.
 * - Media: lazily renders only the active collection's slides, plays at most one `<video>` at a time, offers a Pause/Play control
 *   for multi-slide auto-advance, and respects `prefers-reduced-motion` and data-saver connections.
 */
export function BrandPanel({
  initialView = 'BOTH',
  slidesByView,
  delayMs = 4500,
  lockedTo,
}: {
  initialView?: BrandView;
  slidesByView: Partial<Record<BrandView, HeroSlide[]>>;
  delayMs?: number;
  lockedTo: string | null;
}) {
  const locked = Boolean(lockedTo);
  const startPortal: Portal = initialView === 'WESTLA' || initialView === 'WONDERWOOD' ? initialView : 'BOTH';
  const [selectedPortal, setSelectedPortal] = useState<Portal>(startPortal);
  const activeView: BrandView = locked ? initialView : selectedPortal;
  const portalIndex = PORTALS.indexOf(selectedPortal);

  const slides = slidesByView[activeView] ?? [];
  const total = slides.length;
  const safeDelay = clampBannerDelay(delayMs);

  const [slideIndex, setSlideIndex] = useState(0);
  const [interactionTick, setInteractionTick] = useState(0);
  const [userPaused, setUserPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [hiddenTab, setHiddenTab] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [saveData, setSaveData] = useState(false);
  const [inView, setInView] = useState(false);
  const [videoProgress, setVideoProgress] = useState(0);
  const [brokenVideos, setBrokenVideos] = useState<Set<string>>(() => new Set());

  const sectionRef = useRef<HTMLElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const axisRef = useRef<'x' | 'y' | null>(null);

  const currentSlide = slideIndex >= total ? 0 : slideIndex;
  const activeSlide = slides[currentSlide];
  const slideKey = activeSlide ? `${activeView}:${activeSlide.url.split('?')[0]}` : '';
  const currentIsVideo = Boolean(activeSlide?.kind === 'video' && !saveData && !reducedMotion && !brokenVideos.has(slideKey));
  const canPlay = inView && !hiddenTab && !reducedMotion && !userPaused;
  const paused = hovered || userPaused || hiddenTab || reducedMotion || !inView || total <= 1;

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
    const connection = (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean; type?: string; effectiveType?: string } }).connection;
    if (!connection) return;
    const sync = () => setSaveData(Boolean(connection.saveData) || connection.type === 'cellular' || /(2g|3g)$/.test(connection.effectiveType ?? ''));
    sync();
    connection.addEventListener?.('change', sync);
    return () => connection.removeEventListener?.('change', sync);
  }, []);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting && entry.intersectionRatio > 0.2), { threshold: [0, 0.2, 0.5] });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Control the single active video element (pauses immediately when scrolled out, hidden, reduced motion, or paused).
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !currentIsVideo) return;
    if (!canPlay) {
      v.pause();
      return;
    }
    void v.play().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        setBrokenVideos((prev) => new Set(prev).add(slideKey));
      }
    });
  }, [currentIsVideo, canPlay, slideKey]);

  useEffect(() => {
    if (paused || currentIsVideo) return;
    const t = window.setTimeout(() => setSlideIndex((prev) => (prev + 1) % total), safeDelay);
    return () => window.clearTimeout(t);
  }, [currentSlide, interactionTick, paused, safeDelay, total, currentIsVideo]);

  useEffect(() => setVideoProgress(0), [activeView, currentSlide]);

  const selectPortal = useCallback(
    (next: Portal) => {
      if (locked || next === selectedPortal) return;
      setSelectedPortal(next);
      setSlideIndex(0);
      setInteractionTick((k) => k + 1);
    },
    [locked, selectedPortal],
  );

  const stepPortal = useCallback(
    (delta: -1 | 1) => {
      if (locked) return;
      const next = PORTALS[(portalIndex + delta + PORTALS.length) % PORTALS.length];
      selectPortal(next);
    },
    [locked, portalIndex, selectPortal],
  );

  const goToSlide = useCallback(
    (index: number) => {
      if (total <= 1) return;
      setSlideIndex(((index % total) + total) % total);
      setInteractionTick((k) => k + 1);
    },
    [total],
  );

  const onTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (locked || e.touches.length !== 1) return;
    startXRef.current = e.touches[0].clientX;
    startYRef.current = e.touches[0].clientY;
    axisRef.current = null;
  };

  const onTouchMove = (e: React.TouchEvent<HTMLElement>) => {
    if (locked || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - startXRef.current;
    const dy = e.touches[0].clientY - startYRef.current;
    if (!axisRef.current) {
      if (Math.abs(dx) > Math.abs(dy) + 10) axisRef.current = 'x';
      else if (Math.abs(dy) > 10) axisRef.current = 'y';
    }
  };

  const onTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    if (locked || axisRef.current !== 'x') {
      axisRef.current = null;
      return;
    }
    const touch = e.changedTouches[0];
    axisRef.current = null;
    if (!touch) return;
    const dx = touch.clientX - startXRef.current;
    if (Math.abs(dx) > 40) stepPortal(dx < 0 ? 1 : -1);
  };

  const collectionName = activeView === 'BOTH' ? 'All brands' : BRAND_VIEW_LABEL[activeView];
  const exploreLabel = `Open the ${activeView === 'BOTH' ? 'INDFURN' : BRAND_VIEW_LABEL[activeView]} catalogue`;
  const slideAlt = (i: number) => `${collectionName} showcase slide ${i + 1}`;

  const collectionDots = (
    <div role="group" aria-label="Collections" className="flex items-center">
      {PORTALS.map((portal) => {
        const active = portal === selectedPortal;
        const label = portal === 'BOTH' ? 'All brands' : BRAND_VIEW_LABEL[portal];
        return (
          <button
            key={portal}
            type="button"
            aria-pressed={active}
            aria-label={label}
            onClick={() => selectPortal(portal)}
            className="flex h-11 min-w-11 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-primary"
          >
            <span
              aria-hidden
              className={cn(
                'block h-[2px] rounded-full transition-[width,background-color] duration-300 ease-[var(--ease-arch)] motion-reduce:transition-none',
                active ? 'w-8 bg-primary' : 'w-4 bg-line-strong hover:bg-muted',
              )}
            />
          </button>
        );
      })}
    </div>
  );

  const pauseControl =
    total > 1 && !reducedMotion ? (
      <button
        type="button"
        aria-label={userPaused ? 'Resume slideshow' : 'Pause slideshow'}
        aria-pressed={userPaused}
        onClick={() => setUserPaused((v) => !v)}
        className="press-sm flex size-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink-2 transition-colors hover:bg-tint hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        {userPaused ? <Play className="size-4" aria-hidden /> : <Pause className="size-4" aria-hidden />}
      </button>
    ) : null;

  return (
    <section
      ref={sectionRef}
      data-brand-theme={themeForView(activeView)}
      aria-labelledby="hero-h"
      aria-roledescription="carousel"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onKeyDown={(e) => {
        if (locked) return;
        if (e.key === 'ArrowLeft') stepPortal(-1);
        else if (e.key === 'ArrowRight') stepPortal(1);
      }}
      className="relative flex flex-col overflow-hidden rounded-gallery border border-line bg-surface shadow-contact md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.18fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]"
    >
      <h2 id="hero-h" className="sr-only">
        {activeView === 'BOTH' ? 'INDFURN Collection' : BRAND_VIEW_LABEL[activeView]}
      </h2>
      {/* Phone header (< md): ONE active collection identity at a time + compact collection stepping */}
      <div className="flex min-h-14 items-center justify-between gap-2 border-b border-line bg-surface px-4 py-2 md:hidden">
        {lockedTo ? (
          <BrandLockBadge brand={activeView} customerName={lockedTo} />
        ) : (
          <>
            <CollectionIdentity view={activeView} size="compact" />
            <div className="flex shrink-0 items-center gap-1">
              <button type="button" aria-label="Previous collection" onClick={() => stepPortal(-1)} className={STEP_BTN}>
                <ChevronLeft className="size-4" aria-hidden />
              </button>
              <button type="button" aria-label="Next collection" onClick={() => stepPortal(1)} className={STEP_BTN}>
                <ChevronRight className="size-4" aria-hidden />
              </button>
            </div>
          </>
        )}
      </div>

      {/* Tablet & Desktop editorial identity plinth (md+) */}
      <div className="hidden bg-surface md:flex md:flex-col md:justify-between md:gap-8 md:p-8 lg:p-10 xl:p-12">
        <div className="flex min-h-11 items-center justify-between gap-3">
          {lockedTo ? <BrandLockBadge brand={activeView} customerName={lockedTo} /> : collectionDots}
          {pauseControl}
        </div>

        <CollectionIdentity view={activeView} size="editorial" />

        {locked ? (
          <div className="h-11" aria-hidden />
        ) : (
          <div className="flex items-center gap-2">
            <button type="button" aria-label="Previous collection" onClick={() => stepPortal(-1)} className={STEP_BTN}>
              <ChevronLeft className="size-4" aria-hidden />
            </button>
            <button type="button" aria-label="Next collection" onClick={() => stepPortal(1)} className={STEP_BTN}>
              <ChevronRight className="size-4" aria-hidden />
            </button>
          </div>
        )}
      </div>

      {/* Crisp full-bleed banner stage: ZERO blurred sidebars on phone, tablet, or desktop */}
      <div className="relative aspect-square max-h-[52svh] w-full touch-pan-y overflow-hidden bg-tint select-none md:aspect-[5/4] md:h-full md:max-h-[540px] lg:max-h-[560px]">
        {total > 0 && activeSlide ? (
          <>
            {slides.map((slide, i) => {
              const isCurrent = i === currentSlide;
              const picture = slide.kind === 'video' ? slide.posterUrl : slide.url;
              const playing = isCurrent && currentIsVideo;
              const focal = { '--focal': focalPosition(slide) } as React.CSSProperties;
              return (
                <div
                  key={`${activeView}-${slide.url.split('?')[0]}-${i}`}
                  aria-hidden={!isCurrent}
                  className={cn(
                    'absolute inset-0 transition-opacity duration-700 ease-[var(--ease-arch)] motion-reduce:transition-none',
                    isCurrent ? 'z-[2] opacity-100' : 'pointer-events-none z-[1] opacity-0',
                  )}
                >
                  {picture ? (
                    <img
                      src={picture}
                      alt={playing || !isCurrent ? '' : slideAlt(i)}
                      width={slide.w}
                      height={slide.h}
                      style={focal}
                      draggable={false}
                      loading={i === 0 ? 'eager' : 'lazy'}
                      decoding="async"
                      fetchPriority={i === 0 && activeView === startPortal ? 'high' : 'auto'}
                      className="size-full object-cover [object-position:var(--focal)]"
                    />
                  ) : playing ? null : (
                    <div className="size-full bg-tint" />
                  )}
                  {playing ? (
                    <video
                      ref={videoRef}
                      src={slide.url}
                      poster={slide.posterUrl ?? undefined}
                      muted
                      loop={total <= 1}
                      playsInline
                      preload="metadata"
                      aria-label={`${slideAlt(i)} (video)`}
                      disablePictureInPicture
                      onTimeUpdate={(e) => {
                        if (total <= 1) return;
                        const v = e.currentTarget;
                        if (v.duration > 0) setVideoProgress(v.currentTime / v.duration);
                      }}
                      onEnded={() => {
                        if (total <= 1) return;
                        if (hovered && videoRef.current) {
                          videoRef.current.currentTime = 0;
                          void videoRef.current.play().catch(() => undefined);
                          return;
                        }
                        goToSlide(currentSlide + 1);
                      }}
                      onError={() => setBrokenVideos((prev) => new Set(prev).add(slideKey))}
                      style={focal}
                      className="absolute inset-0 size-full object-cover [object-position:var(--focal)]"
                    />
                  ) : null}
                </div>
              );
            })}

            <Link
              href={`/catalogue?brand=${activeView}`}
              aria-label={exploreLabel}
              data-cursor="view"
              className="absolute inset-0 z-[5] focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-primary"
            />

            {total > 1 ? (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end justify-center p-3">
                <div role="group" aria-label={`${collectionName} slides`} className="glass-scrim pointer-events-auto flex items-center rounded-full px-1">
                  {slides.map((_, i) => (
                    <button
                      key={i}
                      type="button"
                      aria-label={`Show slide ${i + 1} of ${total}`}
                      aria-current={i === currentSlide ? 'true' : undefined}
                      onClick={() => goToSlide(i)}
                      className="flex h-11 min-w-11 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-on-scrim"
                    >
                      <span
                        className={cn(
                          'block h-1.5 rounded-full transition-[width,background-color] duration-300 ease-[var(--ease-arch)] motion-reduce:transition-none',
                          i === currentSlide ? 'w-5 bg-on-scrim' : 'w-1.5 bg-on-scrim/60',
                        )}
                      />
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {total > 1 ? (
              <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-0.5 overflow-hidden bg-scrim/20">
                {currentIsVideo ? (
                  <span style={{ transform: `scaleX(${videoProgress})` }} className="block size-full origin-left bg-on-scrim transition-transform duration-300 ease-linear" />
                ) : (
                  <span
                    key={`${activeView}-${currentSlide}-${interactionTick}-${safeDelay}`}
                    style={
                      reducedMotion
                        ? { transform: 'scaleX(1)', opacity: 0.4 }
                        : {
                            animationName: 'hero-progress',
                            animationDuration: `${safeDelay}ms`,
                            animationTimingFunction: 'linear',
                            animationFillMode: 'forwards',
                            animationPlayState: paused ? 'paused' : 'running',
                          }
                    }
                    className="block size-full origin-left bg-on-scrim"
                  />
                )}
              </span>
            ) : null}
          </>
        ) : (
          <Link
            href={`/catalogue?brand=${activeView}`}
            aria-label={exploreLabel}
            data-cursor="view"
            className="flex size-full flex-col justify-end bg-primary p-6 text-on-primary transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-on-primary md:p-8"
          >
            {hasWordmark(activeView) ? (
              <BrandWordmark brand={activeView} className={activeView === 'WESTLA' ? '[--wm-h:30px] lg:[--wm-h:38px]' : '[--wm-h:36px] lg:[--wm-h:46px]'} decorative />
            ) : (
              <span translate="no" className={cn('leading-none', activeView === 'GENERAL' ? 'face-general text-[40px] font-bold' : 'font-wordmark text-[34px] md:text-[44px]')}>
                {activeView === 'BOTH' ? 'INDFURN' : BRAND_VIEW_LABEL[activeView]}
              </span>
            )}
          </Link>
        )}
      </div>

      {/* Phone footer (< md): minimal 3-dash collection indicator (or Explore link when locked) + pause toggle when needed */}
      {!locked || pauseControl ? (
        <div className="flex min-h-12 items-center justify-between gap-2 border-t border-line bg-surface px-3 py-1 md:hidden">
          {locked ? (
            <Link
              href={`/catalogue?brand=${activeView}`}
              className="group/explore inline-flex min-h-11 items-center px-1 text-sm font-medium text-ink transition-colors hover:text-primary focus-visible:rounded-tag focus-visible:outline-2 focus-visible:outline-primary"
            >
              <span className="border-b border-ink/35 pb-0.5 transition-colors group-hover/explore:border-primary">Explore collection</span>
            </Link>
          ) : (
            collectionDots
          )}
          {pauseControl}
        </div>
      ) : null}
    </section>
  );
}
