'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { BRAND_VIEW_HERO, BRAND_VIEW_LABEL, clampBannerDelay, focalPosition, heroFrameVars, themeForView, viewSlug, type BrandView } from '@/lib/catalogue-shared';
import type { HeroSlide } from '@/lib/catalogue';
import { cn } from '@/lib/utils';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';

const catalogueHref = (view: BrandView) => (view === 'PROMO' ? '/promotions' : `/catalogue?brand=${viewSlug(view)}`);

/** What another Home may change. */
type HeroText = {
  /** Where a tap goes on a slide without a link of its own. Default: the catalogue of that slide's brand. */
  ctaHref?: string;
  /** The hero link's accessible name (it has no visible button). */
  ctaLabel?: string;
  /** The heading and picture names, where the view's own name would be wrong (a firm with two of the three brands). */
  title?: string;
  headingAs?: 'h1' | 'h2';
  /** One quiet line under the picture at every size, in place of the collection name (staff Home: brand selector or lock note). */
  caption?: React.ReactNode;
  /** The line sits above the picture instead of under it. */
  captionAbove?: boolean;
  /** Staff Home on phones and tablets: a band, not a stage, so New arrivals is on the first screen. Desktop keeps its stage. */
  band?: boolean;
};

type HeroProps = { view: BrandView; slides: HeroSlide[]; delayMs?: number; headroom?: number } & HeroText;

/** Previous / next beside the caption: a 36px hairline circle with a 44px hit area. */
const SLIDE_BUTTON =
  'press-sm hit-44 flex size-9 items-center justify-center rounded-full border border-line bg-surface text-ink hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

/** One frame for the pictures and for the typographic panel, so changing brand never moves the page. Sizes: `heroFrameVars`. */
const STAGE =
  'relative w-full overflow-hidden rounded-gallery [aspect-ratio:var(--hero-ar-phone)] max-h-[var(--hero-max-phone)] min-h-[var(--hero-min-phone)] md:[aspect-ratio:var(--hero-ar-tablet)] md:max-h-[var(--hero-max-tablet)] md:min-h-[var(--hero-min-tablet)] xl:[aspect-ratio:auto] xl:h-[var(--hero-h-desktop)] xl:max-h-none xl:min-h-[var(--hero-min-desktop)]';

/** The band's height limits (phone about 2.1:1, tablet about 3:1); the picture still sits full-bleed on its focal point. */
const BAND = { '--hero-min-phone': '150px', '--hero-max-phone': '168px', '--hero-min-tablet': '200px', '--hero-max-tablet': '232px' };

const DRAG_START_PX = 8;
const SETTLE_MS = 340;
const REST_AFTER_MS = 1500;

/** Phones take the smaller copy of a banner, when there is one (image-presets.ts). */
const PHONE = '(max-width: 767px)';
const fullPicture = (slide: HeroSlide) => slide.wideUrl ?? (slide.kind === 'video' ? slide.posterUrl : slide.url);

/** The very file this screen will show for a slide. Whoever loads a banner ahead of time must ask for this one, or it downloads twice. */
export function pictureOnThisScreen(slide: HeroSlide): string | null {
  return (slide.phoneUrl && window.matchMedia(PHONE).matches ? slide.phoneUrl : null) ?? fullPicture(slide);
}

const heroName = (view: BrandView, title?: string) => title ?? (view === 'BOTH' ? 'INDFURN' : BRAND_VIEW_LABEL[view]);

/** The hero has no button: this link covers the picture, so a tap anywhere on it opens the page. Controls sit above it. */
function HeroLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      aria-label={label}
      draggable={false}
      data-cursor="view"
      className="absolute inset-0 z-[5] rounded-gallery focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-primary"
    />
  );
}

/**
 * Home banner (staff, dealer, marketing and Operations Homes): ONE picture card. A swipe or drag moves between the pictures of this
 * deck and nothing else; a tap opens the slide's own page (its linked product, else its brand's catalogue). On the picture: dots and
 * Pause / Play only. Under it: one quiet line. Without banners the brand's name stands in the same frame; another brand's photo, or
 * a stock one, never does.
 */
export function HomeHero(props: HeroProps) {
  return props.slides.length ? <HeroCarousel {...props} /> : <HeroPanel {...props} />;
}

function HeroPanel({ view, headroom = 0, title, headingAs: Heading = 'h1', caption, captionAbove, band = false, ctaHref, ctaLabel }: HeroProps) {
  const copy = BRAND_VIEW_HERO[view];
  const name = heroName(view, title);
  const wordmark = view === 'BOTH' && !title;
  return (
    <section aria-labelledby="hero-h" className="flex flex-col gap-1.5">
      {caption && captionAbove ? <div className="flex min-h-11 items-center px-1">{caption}</div> : null}
      <div data-brand-theme={themeForView(view)} style={{ ...heroFrameVars(headroom), ...(band ? BAND : {}) } as React.CSSProperties} className={cn(STAGE, 'flex flex-col justify-end bg-primary p-6 text-on-primary xl:p-14', !band && 'md:p-10')}>
        <Heading id="hero-h" className="flex flex-col gap-3">
          {!title && hasWordmark(view) ? (
            <BrandWordmark
              brand={view}
              className={view === 'WESTLA' ? '[--wm-h:30px] md:[--wm-h:50px] xl:[--wm-h:68px]' : '[--wm-h:38px] md:[--wm-h:60px] xl:[--wm-h:82px]'}
            />
          ) : (
            <span
              translate="no"
              className={cn(
                'break-words',
                wordmark ? 'font-wordmark text-[32px] leading-none md:text-[54px] xl:text-[72px]' : view === 'GENERAL' ? 'face-general font-bold' : 'font-display',
                !wordmark && (title ? 'text-[32px] leading-[1.1] md:text-[56px] xl:text-[72px]' : 'text-[44px] leading-[1.1] md:text-[76px] xl:text-[104px]'),
              )}
            >
              {name}
            </span>
          )}
          <span className="max-w-md text-[15px] font-medium text-balance md:text-lg">{copy.tagline ?? copy.headline}</span>
        </Heading>
        <HeroLink href={ctaHref ?? catalogueHref(view)} label={ctaLabel ?? `Open the ${name} catalogue`} />
      </div>
      {caption && !captionAbove ? <div className="flex min-h-11 items-center px-1">{caption}</div> : null}
    </section>
  );
}

/**
 * The picture deck: photos and muted videos, full-bleed at each slide's focal point, never blurred at the sides.
 * - Slides are stacked and dissolve by themselves (`.hero-slide` in globals.css). Under a finger or a held mouse button the slide
 *   follows the pointer with its neighbour beside it. Those moves are written straight to the elements, so no React state changes
 *   while the finger moves, and the deck wraps in both directions.
 * - A drag never opens the link: the click that follows it is swallowed.
 * - One `<video>` at a time: poster-only by default on mobile/touch viewports and when network type is unknown (e.g. iOS Safari),
 *   with a subtle "Play video" tap control so 15–25 MB clips never auto-download on 4G/5G phones.
 */
function HeroCarousel({ view, slides: latest, delayMs = 4500, headroom = 0, ctaHref, ctaLabel, title, headingAs: Heading = 'h1', caption, captionAbove, band = false }: HeroProps) {
  // Signed links are kept while the files stay the same, so a later render never restarts a playing video.
  const mediaKey = [view, ...latest.map((s) => [s.url.split('?')[0], s.posterUrl?.split('?')[0], s.w, s.h, s.fx, s.fy, s.link?.href].join(' '))].join('|');
  const [held, setHeld] = useState({ key: mediaKey, slides: latest });
  const [activeIndex, setActiveIndex] = useState(0);
  const [brokenVideos, setBrokenVideos] = useState<Set<number>>(() => new Set());
  const [allowedVideos, setAllowedVideos] = useState<Set<number>>(() => new Set());
  /** Every slide sits in the same frame, so `loading="lazy"` never holds one back: the others wait until the first is on screen. */
  const [loadRest, setLoadRest] = useState(false);
  if (held.key !== mediaKey) {
    setHeld({ key: mediaKey, slides: latest });
    setActiveIndex(0); // another deck starts at its first picture
    setBrokenVideos(new Set());
    setAllowedVideos(new Set());
    setLoadRest(false);
  }
  const slides = held.key === mediaKey ? held.slides : latest;
  const total = slides.length;
  const safeDelay = clampBannerDelay(delayMs);
  const name = heroName(view, title);

  const [interactionTick, setInteractionTick] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [holding, setHolding] = useState(false);
  /** The slide on screen arrived under a finger: it must not start its slow settle from 1.03, which would jump. */
  const [swiped, setSwiped] = useState(false);
  // Off screen until the browser confirms visibility, so SSR HTML never carries a <video>.
  const [hiddenTab, setHiddenTab] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);
  // Default true so SSR/mobile never mounts or downloads a video before network/viewport capabilities are known.
  const [deferVideo, setDeferVideo] = useState(true);
  const [inView, setInView] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [mountedVideo, setMountedVideo] = useState<number | null>(null);

  const firstImage = useRef<HTMLImageElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const slideEls = useRef<(HTMLDivElement | null)[]>([]);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const drag = useRef<{ id: number; x: number; y: number; at: number; dx: number; axis: 'x' | 'y' | null; beside: number | null } | null>(null);
  const settling = useRef<Animation[] | null>(null);
  const swallowClick = useRef(false);

  const current = activeIndex >= total ? 0 : activeIndex;
  const wrap = (i: number) => ((i % total) + total) % total;
  const hasPlayableVideo = (i: number) => slides[i]?.kind === 'video' && !reducedMotion && !brokenVideos.has(i);
  const isVideoAllowed = (i: number) => hasPlayableVideo(i) && (!deferVideo || allowedVideos.has(i));
  const currentIsVideo = isVideoAllowed(current);
  const currentCanTapPlay = hasPlayableVideo(current) && deferVideo && !allowedVideos.has(current);
  const onScreen = inView && !hiddenTab;
  const videoAt = currentIsVideo && (onScreen || mountedVideo === current) ? current : null;
  if (videoAt !== mountedVideo) setMountedVideo(videoAt);

  useEffect(() => {
    const onVisibility = () => setHiddenTab(document.visibilityState === 'hidden');
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    if (loadRest) return;
    // Already loaded before React took over (`onLoad` never fires then), else at the latest after 1.5 s.
    const t = window.setTimeout(() => setLoadRest(true), firstImage.current?.complete ? 0 : REST_AFTER_MS);
    return () => window.clearTimeout(t);
  }, [loadRest, mediaKey]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px), (pointer: coarse)');
    const connection = (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean; type?: string; effectiveType?: string } }).connection;
    const sync = () => {
      // Poster-only on mobile/touch viewports, or whenever network type is unknown (e.g. iOS Safari), on data saver, or on cellular/2G/3G.
      const mobileOrTouch = mq.matches;
      const cellularOrUnknown = !connection || Boolean(connection.saveData) || connection.type === 'cellular' || /(2g|3g)$/.test(connection.effectiveType ?? '');
      setDeferVideo(mobileOrTouch || cellularOrUnknown);
    };
    sync();
    mq.addEventListener('change', sync);
    connection?.addEventListener?.('change', sync);
    return () => {
      mq.removeEventListener('change', sync);
      connection?.removeEventListener?.('change', sync);
    };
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

  useEffect(() => () => settling.current?.forEach((a) => a.cancel()), []);

  const canPlay = onScreen && !reducedMotion && !userPaused;
  const interacting = hovered || holding;
  const paused = interacting || !canPlay || total <= 1;

  const markBroken = useCallback((i: number) => setBrokenVideos((s) => new Set(s).add(i)), []);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || videoAt === null) return;
    if (!canPlay) {
      v.pause();
      return;
    }
    void v.play().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'NotAllowedError') markBroken(videoAt);
    });
  }, [videoAt, canPlay, markBroken]);

  /** Dissolve to a slide: the timer, a dot, an arrow, a video that ended. */
  const goTo = (index: number) => {
    if (total <= 1 || settling.current) return;
    setActiveIndex(wrap(index));
    setSwiped(false);
    setInteractionTick((k) => k + 1);
  };

  useEffect(() => {
    if (paused || currentIsVideo) return;
    const t = window.setTimeout(() => {
      if (settling.current) return;
      setActiveIndex((prev) => (prev + 1) % total);
      setSwiped(false);
    }, safeDelay);
    return () => window.clearTimeout(t);
  }, [current, interactionTick, paused, safeDelay, total, currentIsVideo]);

  function onVideoEnded(i: number) {
    if (i !== current || total <= 1) return;
    const v = videoRef.current;
    if (interacting && v) {
      v.currentTime = 0;
      void v.play().catch(() => undefined);
      return;
    }
    goTo(current + 1);
  }

  /* ---- Swipe / drag ---------------------------------------------------------------------------------------------------------- */

  const release = (el: HTMLElement | null | undefined) => {
    if (!el) return;
    for (const p of ['transform', 'transition', 'opacity']) el.style.removeProperty(p);
  };
  const hold = (el: HTMLElement | null | undefined, x: number) => {
    if (!el) return;
    el.style.transition = 'none';
    el.style.opacity = '1';
    el.style.transform = `translate3d(${x}px,0,0)`;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0) || settling.current) return;
    swallowClick.current = false;
    if ((e.target as HTMLElement).closest('[data-hero-control]')) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp, dx: 0, axis: null, beside: null };
    setHolding(true);
    setLoadRest(true); // the neighbour may be pulled into view
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.axis) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < DRAG_START_PX) return;
      d.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      swallowClick.current = true; // any drag, sideways or not, is not a tap
      if (d.axis === 'x') e.currentTarget.setPointerCapture(e.pointerId);
    }
    if (d.axis !== 'x' || total <= 1) return;
    d.dx = dx;
    const width = e.currentTarget.clientWidth;
    const beside = wrap(current + (dx < 0 ? 1 : -1));
    if (d.beside !== null && d.beside !== beside) release(slideEls.current[d.beside]);
    d.beside = beside;
    hold(slideEls.current[current], dx);
    hold(slideEls.current[beside], dx + (dx < 0 ? width : -width));
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    setHolding(false);
    // The click of this same gesture comes right after the pointer is lifted; nothing later may be swallowed.
    window.setTimeout(() => (swallowClick.current = false), 60);
    const from = slideEls.current[current];
    const to = d.beside === null ? null : slideEls.current[d.beside];
    if (d.axis !== 'x' || !from || !to || d.beside === null) return setInteractionTick((k) => k + 1);

    const width = e.currentTarget.clientWidth;
    const speed = Math.abs(d.dx) / Math.max(1, e.timeStamp - d.at);
    const advance = !cancelled && (Math.abs(d.dx) > Math.min(72, width * 0.2) || (speed > 0.35 && Math.abs(d.dx) > 24));
    const side = d.dx < 0 ? width : -width; // where the neighbour waits
    const target = d.beside;
    const run = (el: HTMLElement, x: number) =>
      el.animate([{ transform: el.style.transform }, { transform: `translate3d(${x}px,0,0)` }], { duration: reducedMotion ? 1 : SETTLE_MS, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });
    const moves = [run(from, advance ? -side : 0), run(to, advance ? 0 : side)];
    settling.current = moves;
    void Promise.all(moves.map((m) => m.finished)).then(
      () => {
        // The new slide becomes the active one before the hand-placed styles go, all within one frame.
        flushSync(() => {
          if (advance) {
            setActiveIndex(target);
            setSwiped(true);
          }
          setInteractionTick((k) => k + 1);
        });
        moves.forEach((m) => m.cancel());
        release(from);
        release(to);
        settling.current = null;
      },
      () => (settling.current = null), // the page was left mid-swipe
    );
  };

  const link = slides[current]?.link;
  const linkView = slides[current]?.brand ?? view;
  const href = link?.href ?? ctaHref ?? catalogueHref(linkView);
  const hrefLabel = link?.label ?? ctaLabel ?? `Open the ${heroName(linkView, title)} catalogue`;
  const alt = (i: number) => `${title ?? BRAND_VIEW_LABEL[view]} showcase slide ${i + 1}`;

  const line = (
      <div className={cn('items-center justify-between gap-4 px-1', caption ? 'flex min-h-11' : 'contents md:flex md:min-h-11')}>
        <Heading id="hero-h" translate="no" className={cn('sr-only', !caption && 'min-w-0 font-semibold tracking-[-0.01em] text-ink md:not-sr-only md:truncate md:text-lg md:leading-none')}>
          {!title && hasWordmark(view) ? <BrandWordmark brand={view} height={view === 'WESTLA' ? '14px' : '18px'} /> : name}
          {view === 'BOTH' && !title ? ' Collection' : null}
        </Heading>
        {caption ? <div className="min-w-0 flex-1">{caption}</div> : null}
        {total > 1 ? (
          <div role="group" aria-label="Slide controls" className="hidden shrink-0 items-center gap-2 [@media(min-width:1024px)_and_(hover:hover)_and_(pointer:fine)]:flex">
            <button type="button" aria-label="Previous slide" onClick={() => goTo(current - 1)} className={SLIDE_BUTTON}>
              <ChevronLeft className="size-4" aria-hidden />
            </button>
            <span className="min-w-12 text-center text-xs font-semibold text-ink-2 tabular-nums">
              {current + 1} / {total}
            </span>
            <button type="button" aria-label="Next slide" onClick={() => goTo(current + 1)} className={SLIDE_BUTTON}>
              <ChevronRight className="size-4" aria-hidden />
            </button>
          </div>
        ) : null}
      </div>
  );

  return (
    <section
      ref={sectionRef}
      aria-labelledby="hero-h"
      aria-roledescription="carousel"
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHovered(true)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && setHovered(false)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') goTo(current - 1);
        else if (e.key === 'ArrowRight') goTo(current + 1);
      }}
      className="flex flex-col gap-1.5"
    >
      {captionAbove ? line : null}
      <div
        ref={stageRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={(e) => endDrag(e, true)}
        onDragStart={(e) => e.preventDefault()}
        onClickCapture={(e) => {
          if (!swallowClick.current) return;
          swallowClick.current = false;
          e.preventDefault();
          e.stopPropagation();
        }}
        data-swiped={swiped}
        style={{ ...heroFrameVars(headroom), ...(band ? BAND : {}), '--dwell': `${safeDelay + 700}ms` } as React.CSSProperties}
        className={cn(STAGE, 'hero-stage touch-pan-y bg-tint shadow-contact select-none')}
      >
        {slides.map((slide, i) => {
          const focal = { '--focal': focalPosition(slide) } as React.CSSProperties;
          const picture = fullPicture(slide);
          const playing = videoAt === i;
          return (
            <div
              key={`${slide.url.split('?')[0]}-${i}`}
              ref={(el) => {
                slideEls.current[i] = el;
              }}
              data-active={i === current}
              aria-hidden={i !== current}
              className="hero-slide overflow-hidden bg-tint"
            >
              {picture && (i === 0 || i === current || loadRest) ? (
                <picture className="contents">
                  {slide.phoneUrl ? <source media={PHONE} srcSet={slide.phoneUrl} /> : null}
                  <img
                    ref={i === 0 ? firstImage : undefined}
                    onLoad={i === 0 ? () => setLoadRest(true) : undefined}
                    onError={i === 0 ? () => setLoadRest(true) : undefined}
                    src={picture}
                    alt={playing ? '' : alt(i)}
                    width={slide.w}
                    height={slide.h}
                    style={focal}
                    draggable={false}
                    loading={i === 0 ? 'eager' : 'lazy'}
                    decoding="async"
                    fetchPriority={i === 0 ? 'high' : i === current ? 'auto' : 'low'}
                    className={cn('size-full object-cover [object-position:var(--focal)]', slide.kind !== 'video' && 'hero-settle')}
                  />
                </picture>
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
                  onEnded={() => onVideoEnded(i)}
                  onError={() => (latest[i] && latest[i].url !== slide.url ? setHeld({ key: mediaKey, slides: latest }) : markBroken(i))}
                  style={focal}
                  className="absolute inset-0 size-full object-cover [object-position:var(--focal)]"
                />
              ) : null}
            </div>
          );
        })}

        <HeroLink href={href} label={hrefLabel} />
        <span aria-hidden className="pointer-events-none absolute inset-0 z-[6] rounded-gallery ring-1 ring-ink/10 ring-inset" />

        {total > 1 || currentCanTapPlay ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-center justify-between gap-2 p-2.5 md:p-4">
            {total > 1 ? (
              <div data-hero-control role="group" aria-label="Banner slides" className="pointer-events-auto relative flex min-w-0 items-center px-1.5">
                <span aria-hidden className="glass-scrim absolute inset-x-0 inset-y-2.5 rounded-full" />
                {slides.map((_, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-label={`Show slide ${i + 1} of ${total}`}
                    aria-current={i === current ? 'true' : undefined}
                    onClick={() => goTo(i)}
                    className="relative flex h-11 w-11 min-w-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-on-scrim"
                  >
                    <span
                      className={cn(
                        'block h-1.5 rounded-full transition-[width,background-color] duration-300 ease-[var(--ease-arch)] motion-reduce:transition-none',
                        i === current ? 'w-4 bg-on-scrim' : 'w-1.5 bg-on-scrim/65',
                      )}
                    />
                  </button>
                ))}
              </div>
            ) : (
              <span />
            )}
            <div className="pointer-events-auto flex shrink-0 items-center gap-2">
              {currentCanTapPlay ? (
                <button
                  type="button"
                  data-hero-control
                  onClick={() => {
                    setUserPaused(false);
                    setAllowedVideos((prev) => new Set(prev).add(current));
                  }}
                  className="glass-scrim press-sm inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold text-on-scrim focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-scrim"
                >
                  <Play className="size-3.5" aria-hidden />
                  <span>Play video</span>
                </button>
              ) : null}
              {total > 1 && !reducedMotion ? (
                <button
                  type="button"
                  data-hero-control
                  aria-label={userPaused ? 'Resume slideshow' : 'Pause slideshow'}
                  onClick={() => setUserPaused((v) => !v)}
                  className="glass-scrim press-sm flex size-11 shrink-0 items-center justify-center rounded-full text-on-scrim focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-scrim"
                >
                  {userPaused ? <Play className="size-4" aria-hidden /> : <Pause className="size-4" aria-hidden />}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {captionAbove ? null : line}
    </section>
  );
}
