'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { BRAND_VIEW_HERO, BRAND_VIEW_LABEL, clampBannerDelay, focalPosition, heroFrame, heroFrameVars, themeForView, type BrandView } from '@/lib/catalogue-shared';
import { bannerShowsWhole, getPhotoFrameMode } from '@/lib/images/framing';
import type { HeroSlide } from '@/lib/catalogue';
import { cn } from '@/lib/utils';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';

const exploreHref = (view: BrandView) => `/catalogue?brand=${view}`;

/** What another Home may change. The staff Home passes none of it. */
type HeroText = {
  /** Where a tap on the hero goes. */
  ctaHref?: string;
  /** The hero link's accessible name (it has no visible button). */
  ctaLabel?: string;
  /** The heading and picture names, where the view's own name would be wrong (a firm with two of the three brands). */
  title?: string;
  headingAs?: 'h1' | 'h2';
  /**
   * The top row of the same panel (the staff Home's brand portals). With it there is no bar under the stage: the header names the
   * brands, the dots show at every width and the heading is for screen readers.
   */
  header?: React.ReactNode;
  /** Told which pool the slide on screen belongs to, so the header can mark it. */
  onSlideBrand?: (brand: BrandView | undefined) => void;
};

/** Previous / next in the desktop bar: a 36px hairline circle with a 44px hit area. */
const SLIDE_BUTTON =
  'press-sm hit-44 flex size-9 items-center justify-center rounded-full border border-line bg-surface text-ink hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

/**
 * The hero has no button: this empty link covers it (the stage of the carousel, the whole typographic panel) so a tap or click
 * anywhere opens the catalogue. The slide dots sit above it (z-10, their own pointer events), so they never nest in the link.
 */
function HeroLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      aria-label={label}
      data-cursor="view"
      className="absolute inset-0 z-[5] focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-primary"
    />
  );
}

/**
 * Home hero. With banners: the carousel below. Without: the brand's name set large in its own palette. Another pool's photo,
 * or a stock one, never stands in.
 */
export function HomeHero({ view, slides, delayMs = 4500, headroom = 0, ...text }: { view: BrandView; slides: HeroSlide[]; delayMs?: number; headroom?: number } & HeroText) {
  if (slides.length) return <HeroCarousel view={view} slides={slides} delayMs={delayMs} headroom={headroom} {...text} />;
  const copy = BRAND_VIEW_HERO[view];
  const name = text.title ?? (view === 'BOTH' ? 'INDFURN' : BRAND_VIEW_LABEL[view]);
  const wordmark = view === 'BOTH' && !text.title;
  const Heading = text.headingAs ?? 'h1';
  const panel = (
    <section
      aria-labelledby="hero-h"
      data-brand-theme={themeForView(view)}
      className={cn('relative flex min-h-[240px] flex-col justify-end gap-8 overflow-hidden bg-primary p-6 text-on-primary md:min-h-[300px] md:p-10 xl:min-h-[420px] xl:p-14', !text.header && 'rounded-gallery')}
    >
      <div className="flex flex-col gap-3">
        <Heading id="hero-h" className="flex flex-col gap-3">
          {!text.title && hasWordmark(view) ? (
            // The official wordmark, white (on-primary) on the brand's own panel.
            <BrandWordmark
              brand={view}
              className={view === 'WESTLA' ? '[--wm-h:34px] md:[--wm-h:50px] xl:[--wm-h:68px]' : '[--wm-h:42px] md:[--wm-h:60px] xl:[--wm-h:82px]'}
            />
          ) : (
            <span
              translate="no"
              className={cn(
                'leading-[0.95] break-words',
                wordmark ? 'font-wordmark text-[34px] md:text-[54px] xl:text-[72px]' : view === 'GENERAL' ? 'face-general font-bold' : 'font-display font-semibold',
                !wordmark && (text.title ? 'text-[34px] md:text-[56px] xl:text-[72px]' : 'text-[52px] md:text-[76px] xl:text-[104px]'),
              )}
            >
              {name}
            </span>
          )}
          <span className="max-w-md text-[15px] font-medium text-balance md:text-lg">{copy.tagline ?? copy.headline}</span>
        </Heading>
      </div>
      <HeroLink href={text.ctaHref ?? exploreHref(view)} label={text.ctaLabel ?? `Open the ${name} catalogue`} />
    </section>
  );
  if (!text.header) return panel;
  return (
    <div className="overflow-hidden rounded-gallery border border-line bg-surface">
      {text.header}
      {panel}
    </div>
  );
}

/**
 * Banner carousel: images and muted looping videos, mixed per view.
 * The stage has one fixed shape per screen size (`heroFrame`: phone 4/3, tablet 16/9, desktop a cinema height tied to the screen,
 * through CSS variables), whatever the photos are, so nothing is measured until after hydration and Home never shifts. Slides use
 * the shared 75% visibility rule (`bannerShowsWhole`): fill around their saved focal point if at least 75% stays visible, otherwise
 * show whole centred over a softly blurred copy with a softened join. There is no Explore button: an empty link covers the stage, so
 * a tap or click on the picture opens the catalogue. Phones get the dots, centred on the media; from 768px a slim bar under the
 * stage holds the brand name, with a hairline of progress along its top edge.
 * From 1280px the media carries nothing at all (no copy, scrim or controls): slides dissolve, a photo settles from 1.03 to 1, and
 * the bar below also holds previous / 01 / 04 / next for mice and trackpads. Touch screens of any width swipe and never see arrows.
 * The desktop height is capped so the hero and its bar end above the floating dock.
 * Images advance every `delayMs`. A video plays to its end and then advances (a single video loops). Touch, drag and hover
 * pause auto-advance.
 * Data: every slide is its picture (a video's is its WebP poster). A <video> exists only for the slide on screen, once the hero
 * is in the viewport of a visible tab, and never on mobile data / data saver or with reduced motion; those keep the posters,
 * which advance like pictures.
 */
function HeroCarousel({ view, slides: latest, delayMs, headroom, ctaHref, ctaLabel, title, headingAs: Heading = 'h1', header, onSlideBrand }: { view: BrandView; slides: HeroSlide[]; delayMs: number; headroom: number } & HeroText) {
  // The links this carousel started with are kept while the files are the same: a new `?token=` on a later render would restart a
  // playing video and download it again.
  const mediaKey = latest.map((s) => [s.url.split('?')[0], s.posterUrl?.split('?')[0], s.w, s.h, s.fx, s.fy].join(' ')).join('|');
  const [held, setHeld] = useState({ key: mediaKey, slides: latest });
  if (held.key !== mediaKey) setHeld({ key: mediaKey, slides: latest });
  const slides = held.key === mediaKey ? held.slides : latest;
  const total = slides.length;
  const frameVars = heroFrameVars(headroom) as React.CSSProperties;
  const safeDelay = clampBannerDelay(delayMs);
  const name = title ?? (view === 'BOTH' ? 'INDFURN' : BRAND_VIEW_LABEL[view]);

  const [activeIndex, setActiveIndex] = useState(0);
  const [interactionTick, setInteractionTick] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [touching, setTouching] = useState(false);
  const [draggingX, setDraggingX] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  // Off screen until the browser says otherwise, so the server's HTML never carries a <video>.
  const [hiddenTab, setHiddenTab] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [saveData, setSaveData] = useState(false);
  const [inView, setInView] = useState(false);
  const [mountedVideo, setMountedVideo] = useState<number | null>(null);
  const [videoProgress, setVideoProgress] = useState(0);
  const [brokenVideos, setBrokenVideos] = useState<Set<number>>(() => new Set());

  const sectionRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [stageAspect, setStageAspect] = useState<number | null>(null);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const axisRef = useRef<'x' | 'y' | null>(null);
  const dragOffsetRef = useRef(0);

  // Keep activeIndex valid if slides length shrinks (e.g., navigation or banner edit).
  const current = activeIndex >= total ? 0 : activeIndex;
  const slideBrand = slides[current]?.brand;
  useEffect(() => onSlideBrand?.(slideBrand), [slideBrand, onSlideBrand]);
  const isVideo = (i: number) => slides[i]?.kind === 'video' && !saveData && !reducedMotion && !brokenVideos.has(i);
  const currentIsVideo = isVideo(current);
  const onScreen = inView && !hiddenTab;
  // Mounted when its slide is first on screen; kept (paused) while it stays the current slide, so scrolling away and back does not
  // fetch it again.
  const videoAt = currentIsVideo && (onScreen || mountedVideo === current) ? current : null;
  if (videoAt !== mountedVideo) setMountedVideo(videoAt);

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

  // Data saver or a mobile network: posters only. (Safari does not report this.)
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
    const io = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting && entry.intersectionRatio > 0.25), { threshold: [0, 0.25, 0.5] });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Measure the live hero stage so unusual/short/wide viewports follow the exact 75% visibility rule.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) setStageAspect(el.clientWidth / el.clientHeight);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const canPlay = inView && !hiddenTab && !reducedMotion;
  const interacting = hovered || touching;
  const paused = interacting || hiddenTab || reducedMotion || !inView || total <= 1;

  const markBroken = useCallback((i: number) => setBrokenVideos((s) => new Set(s).add(i)), []);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || videoAt === null) return;
    if (!canPlay) {
      v.pause();
      return;
    }
    void v.play().catch((error: unknown) => {
      // Autoplay refused (power saving): show the poster and move on by the timer. A play() cut short by pause() is not that.
      if (error instanceof DOMException && error.name === 'NotAllowedError') markBroken(videoAt);
    });
  }, [videoAt, canPlay, markBroken]);

  // Images advance on a timer; a video advances when it ends (see onEnded). A video that will not play falls back to the timer.
  useEffect(() => {
    if (paused || currentIsVideo) return;
    const t = window.setTimeout(() => setActiveIndex((prev) => (prev + 1) % total), safeDelay);
    return () => window.clearTimeout(t);
  }, [current, interactionTick, paused, safeDelay, total, currentIsVideo]);

  useEffect(() => setVideoProgress(0), [current]);

  const goTo = useCallback(
    (index: number) => {
      if (total <= 1) return;
      const wrapped = ((index % total) + total) % total;
      setActiveIndex(wrapped);
      setInteractionTick((k) => k + 1);
    },
    [total],
  );

  function onVideoEnded(i: number) {
    if (i !== current || total <= 1) return;
    const v = videoRef.current;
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

  const alt = (i: number) => `${title ?? BRAND_VIEW_LABEL[view]} showcase slide ${i + 1}`;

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
      className="relative flex flex-col overflow-hidden rounded-gallery border border-line bg-surface"
    >
      {header}
      {/* The stage: one fixed shape per screen size (see heroFrame) */}
      <div
        ref={stageRef}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={endTouch}
        onTouchCancel={endTouch}
        style={frameVars}
        className="relative w-full touch-pan-y overflow-hidden bg-tint select-none [aspect-ratio:var(--hero-ar-phone)] max-h-[var(--hero-max-phone)] min-h-[var(--hero-min-phone)] md:[aspect-ratio:var(--hero-ar-tablet)] md:max-h-[var(--hero-max-tablet)] md:min-h-[var(--hero-min-tablet)] xl:[aspect-ratio:auto] xl:h-[var(--hero-h-desktop)] xl:max-h-none xl:min-h-[var(--hero-min-desktop)]"
      >
        <div
          style={{ '--track-x': `calc(-${current * 100}% + ${dragOffset}px)`, '--dwell': `${safeDelay + 900}ms` } as React.CSSProperties}
          className={cn(
            'absolute inset-0 flex will-change-transform [transform:translate3d(var(--track-x),0,0)] xl:[transform:none]',
            draggingX ? 'transition-none' : 'transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
          )}
        >
          {slides.map((slide, i) => {
            const phoneWhole = bannerShowsWhole(slide, heroFrame('phone').aspect);
            const tabletWhole = bannerShowsWhole(slide, heroFrame('tablet').aspect);
            const desktopWhole = bannerShowsWhole(slide, heroFrame('desktop').aspect);
            const liveWhole = stageAspect !== null ? bannerShowsWhole(slide, stageAspect) : null;
            const showBackdrop = liveWhole !== null ? liveWhole : phoneWhole || tabletWhole || desktopWhole;
            const backdrop = slide.kind === 'video' ? slide.posterUrl : slide.url;
            const focal = { '--focal': focalPosition(slide) } as React.CSSProperties;
            const exposeAxis =
              liveWhole && stageAspect !== null
                ? getPhotoFrameMode(slide.w, slide.h, stageAspect, 1).exposeAxis
                : null;
            const joinMask: React.CSSProperties | undefined =
              exposeAxis === 'x'
                ? {
                    WebkitMaskImage: 'linear-gradient(to right, transparent 0%, #000 3%, #000 97%, transparent 100%)',
                    maskImage: 'linear-gradient(to right, transparent 0%, #000 3%, #000 97%, transparent 100%)',
                  }
                : exposeAxis === 'y'
                  ? {
                      WebkitMaskImage: 'linear-gradient(to bottom, transparent 0%, #000 3%, #000 97%, transparent 100%)',
                      maskImage: 'linear-gradient(to bottom, transparent 0%, #000 3%, #000 97%, transparent 100%)',
                    }
                  : undefined;
            const fit =
              liveWhole !== null
                ? liveWhole
                  ? 'object-contain object-center animate-none!'
                  : 'object-cover [object-position:var(--focal)]'
                : cn(
                    phoneWhole ? 'max-md:object-contain max-md:object-center max-md:animate-none!' : 'max-md:object-cover max-md:[object-position:var(--focal)]',
                    tabletWhole ? 'md:max-xl:object-contain md:max-xl:object-center md:max-xl:animate-none!' : 'md:max-xl:object-cover md:max-xl:[object-position:var(--focal)]',
                    desktopWhole ? 'xl:object-contain xl:object-center xl:animate-none!' : 'xl:object-cover xl:[object-position:var(--focal)]',
                  );
            const backdropVis =
              liveWhole !== null
                ? ''
                : cn(phoneWhole ? 'block' : 'hidden', tabletWhole ? 'md:block' : 'md:hidden', desktopWhole ? 'xl:block' : 'xl:hidden');
            const picture = slide.kind === 'video' ? slide.posterUrl : slide.url;
            const playing = videoAt === i;
            return (
              <div key={`${slide.url.split('?')[0]}-${i}`} data-active={i === current} className="hero-slide relative h-full w-full shrink-0 overflow-hidden bg-tint">
                {showBackdrop && backdrop ? (
                  <img
                    src={backdrop}
                    alt=""
                    aria-hidden
                    draggable={false}
                    loading={i === 0 ? 'eager' : 'lazy'}
                    decoding="async"
                    data-photo-backdrop="blur"
                    className={cn('pointer-events-none absolute inset-0 size-full scale-[1.18] object-cover opacity-60 blur-2xl saturate-[1.08] select-none', backdropVis)}
                  />
                ) : null}
                {picture ? (
                  <img
                    src={picture}
                    alt={playing ? '' : alt(i)}
                    width={slide.w}
                    height={slide.h}
                    style={{ ...focal, ...joinMask }}
                    draggable={false}
                    loading={i === 0 ? 'eager' : 'lazy'}
                    decoding="async"
                    fetchPriority={i === 0 ? 'high' : 'auto'}
                    className={cn('relative size-full', slide.kind !== 'video' && 'hero-settle', fit)}
                  />
                ) : playing ? null : (
                  <div className="size-full bg-tint" role="img" aria-label={alt(i)} />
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
                    aria-label={`${alt(i)} (video)`}
                    disablePictureInPicture
                    onTimeUpdate={(e) => {
                      if (total <= 1) return;
                      const v = e.currentTarget;
                      if (v.duration > 0) setVideoProgress(v.currentTime / v.duration);
                    }}
                    onEnded={() => onVideoEnded(i)}
                    // An expired link first gets the newest one the server sent; only then is the clip given up.
                    onError={() => (latest[i] && latest[i].url !== slide.url ? setHeld({ key: mediaKey, slides: latest }) : markBroken(i))}
                    style={{ ...focal, ...joinMask }}
                    className={cn('absolute inset-0 size-full', fit)}
                  />
                ) : null}
              </div>
            );
          })}
        </div>

        {/* The whole stage opens the catalogue (no button). The dots below float above this link. */}
        <HeroLink href={ctaHref ?? exploreHref(view)} label={ctaLabel ?? `Open the ${name} catalogue`} />

        {/* Phones only, or every width under a header: the dots, centred at the foot of the media. */}
        {total > 1 ? (
          <div className={cn('pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end justify-center p-3', !header && 'md:hidden')}>
            <div className="glass-scrim pointer-events-auto relative flex items-center rounded-full px-1" role="group" aria-label="Hero slides">
              {/* One pill glides over fixed-width dots: only its transform changes. */}
              <span aria-hidden className="pointer-events-none absolute top-1/2 left-2 -mt-[3px] h-1.5 w-4 rounded-full bg-on-scrim transition-transform duration-[280ms] ease-[var(--ease-arch)] motion-reduce:transition-none" style={{ transform: `translateX(${current * 24}px)` }} />
              {slides.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={`Show slide ${i + 1} of ${total}`}
                  aria-current={i === current ? 'true' : undefined}
                  onClick={() => goTo(i)}
                  className="flex h-11 w-6 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-on-scrim"
                >
                  <span className={cn('block size-1.5 rounded-full bg-on-scrim/75 transition-opacity duration-[280ms]', i === current && 'opacity-0')} />
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {/* Desktop: the media carries nothing at all. Controls and the brand name sit in the bar below it. */}
      </div>

      {header ? (
        <Heading id="hero-h" className="sr-only">
          {name}
        </Heading>
      ) : (
        <>
      {/* Bar under the stage from 768px (on phones only the heading stays, for screen readers). From 1280px it is a little airier and
          also holds the slide controls, so nothing ever sits on top of the desktop media. */}
      <div className="contents md:relative md:flex md:min-h-[60px] md:items-center md:justify-between md:gap-4 md:border-t md:border-line md:bg-surface md:py-2 md:pr-3 md:pl-6 xl:min-h-[76px] xl:gap-6 xl:py-4 xl:pr-7 xl:pl-7">
        {total > 1 ? (
          <span aria-hidden className="absolute inset-x-0 -top-px hidden h-0.5 overflow-hidden bg-line md:block">
            {currentIsVideo ? (
              <span style={{ transform: `scaleX(${videoProgress})` }} className="block size-full origin-left bg-primary transition-transform duration-300 ease-linear" />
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
                className="block size-full origin-left bg-primary"
              />
            )}
          </span>
        ) : null}
        <Heading id="hero-h" translate="no" className="sr-only min-w-0 font-display font-semibold tracking-[-0.01em] text-ink md:not-sr-only md:truncate md:text-[22px] md:leading-none">
          {!title && hasWordmark(view) ? <BrandWordmark brand={view} height={view === 'WESTLA' ? '17px' : '21px'} /> : name}
          {view === 'BOTH' && !title ? <span className="hidden xl:inline"> Collection</span> : null}
        </Heading>
        {/* Below 1280px this wrapper is `contents`: the bar lays out exactly as if it were not there. */}
        <div className="contents xl:flex xl:shrink-0 xl:items-center xl:gap-5">
          {/* Desktop with a mouse or trackpad only (1280px and up, hover and fine pointer). Touch screens swipe. */}
          {total > 1 ? (
            <div role="group" aria-label="Slide controls" className="hidden items-center gap-2 [@media(min-width:1280px)_and_(hover:hover)_and_(pointer:fine)]:flex">
              <button type="button" aria-label="Previous slide" onClick={() => goTo(current - 1)} className={SLIDE_BUTTON}>
                <ChevronLeft className="size-4" aria-hidden />
              </button>
              <span className="min-w-[4.25rem] text-center text-xs font-semibold text-ink-2 tabular-nums">
                {String(current + 1).padStart(2, '0')} / {String(total).padStart(2, '0')}
              </span>
              <button type="button" aria-label="Next slide" onClick={() => goTo(current + 1)} className={SLIDE_BUTTON}>
                <ChevronRight className="size-4" aria-hidden />
              </button>
            </div>
          ) : null}
        </div>
      </div>
        </>
      )}
    </section>
  );
}
