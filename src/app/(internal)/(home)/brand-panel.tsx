'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Pause, Play } from 'lucide-react';
import { BrandLockBadge } from '@/components/brand-lock-badge';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';
import type { HeroSlide } from '@/lib/catalogue';
import { BRAND_VIEW_HERO, BRAND_VIEW_LABEL, clampBannerDelay, focalPosition, themeForView, type BrandView } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

type Portal = 'BOTH' | 'WESTLA' | 'WONDERWOOD';
const PORTALS: Portal[] = ['BOTH', 'WESTLA', 'WONDERWOOD'];

function CollectionIdentity({ view }: { view: BrandView }) {
  const copy = BRAND_VIEW_HERO[view];
  const label = view === 'BOTH' ? 'INDFURN Collection' : BRAND_VIEW_LABEL[view];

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
                : 'font-display text-[32px] leading-[1.1] lg:text-[40px] xl:text-[46px]',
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
 * - Unlocked: three brand tabs, a horizontal swipe or the Left/Right arrow keys switch between All brands, VESLA and Wonderwud;
 *   each view renders ONLY its own slides in its own scoped brand palette.
 * - Locked customer visit: holds its single locked brand with `BrandLockBadge` and no tabs.
 * - Media: lazily renders only the active collection's slides, plays at most one `<video>` at a time, shows a Pause/Play control on the
 *   picture while slides change by themselves (they also wait under a finger or the mouse), and respects `prefers-reduced-motion` and data-saver connections.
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

  // A finger on the picture holds the slide, as the mouse does.
  const onTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    setHovered(true);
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
    setHovered(false);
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

  const brandTabs = (
    <div role="group" aria-label="Brand" className="flex min-w-0 flex-1 md:-ml-2.5 md:flex-none lg:-ml-3">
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
            className={cn(
              'relative flex h-12 min-w-0 flex-1 items-center justify-center px-3 text-sm font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-primary md:flex-none md:px-2.5 lg:px-3',
              active ? 'text-ink' : 'text-muted hover:text-ink',
            )}
          >
            {hasWordmark(portal) ? <BrandWordmark brand={portal} className={portal === 'WESTLA' ? '[--wm-h:12px]' : '[--wm-h:15px]'} decorative /> : label}
            <span
              aria-hidden
              className={cn('absolute inset-x-3 md:inset-x-2.5 lg:inset-x-3 bottom-0 h-0.5 rounded-full bg-primary transition-opacity duration-300 motion-reduce:transition-none', active ? 'opacity-100' : 'opacity-0')}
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
        onClick={() => setUserPaused((v) => !v)}
        className="glass-scrim press-sm pointer-events-auto absolute right-3 bottom-3 z-10 flex size-11 items-center justify-center rounded-full text-on-scrim focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-scrim"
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
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHovered(true)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && setHovered(false)}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={() => setHovered(false)}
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
      {/* Phones: one slim row of brand tabs, then the picture. */}
      <div className={cn('flex items-center bg-surface md:hidden', lockedTo ? 'min-h-14 border-b border-line px-4 py-2' : 'px-1')}>{lockedTo ? <BrandLockBadge brand={activeView} /> : brandTabs}</div>

      {/* Tablet & Desktop editorial identity plinth (md+) */}
      <div className="hidden bg-surface md:flex md:flex-col md:justify-between md:gap-8 md:p-8 lg:p-10 xl:p-12">
        <div className={cn('flex min-h-11 items-center', !lockedTo && 'border-b border-line')}>{lockedTo ? <BrandLockBadge brand={activeView} /> : brandTabs}</div>

        <CollectionIdentity view={activeView} />
      </div>

      {/* Crisp full-bleed banner stage: ZERO blurred sidebars on phone, tablet, or desktop */}
      <div className="relative aspect-[16/9] w-full touch-pan-y overflow-hidden bg-tint select-none md:aspect-[5/4] md:h-full md:max-h-[540px] lg:max-h-[560px]">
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

            {pauseControl}

            {total > 1 ? (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end justify-center p-3">
                <div role="group" aria-label={`${collectionName} slides`} className="pointer-events-auto relative flex items-center">
                  <span aria-hidden className="glass-scrim absolute inset-x-1.5 inset-y-3 rounded-full" />
                  {slides.map((_, i) => (
                    <button
                      key={i}
                      type="button"
                      aria-label={`Show slide ${i + 1} of ${total}`}
                      aria-current={i === currentSlide ? 'true' : undefined}
                      onClick={() => goToSlide(i)}
                      className="relative flex h-11 min-w-11 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-on-scrim"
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

    </section>
  );
}
