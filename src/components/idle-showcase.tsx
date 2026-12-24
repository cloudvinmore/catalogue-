'use client';

import { swatchBackground } from '@/lib/color-presets';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { AnimatePresence, m } from 'motion/react';
import { loadShowcase } from '@/app/kiosk/actions';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';
import { flushDrafts } from '@/components/draft-keeper';
import { EASE_ARCH } from '@/components/motion/presets';
import { ProductPhoto } from '@/components/product-photo';
import { brandDot } from '@/components/ui/badge';
import { BRAND_DISPLAY, themeForView, type BrandView } from '@/lib/catalogue-shared';
import { useSlideLevelling } from '@/lib/images/use-slide-levelling';
import {
  AUTO_KIOSK_CHANGE_EVENT,
  AUTO_KIOSK_MS,
  autoKioskOn,
  SHOWCASE_DWELL_MS,
  type ShowcasePayload,
  type ShowcaseSlide,
} from '@/lib/kiosk-shared';
import { cn } from '@/lib/utils';

/*
 * The 5-minute idle showcase. An overlay on the screen that went quiet, not a page of its own:
 * uses the exact same edge-to-edge frameless stage as `/kiosk`, with no slideshow filters applied
 * (newest products of the current catalogue only). Price-free for everyone.
 */

const EXEMPT_PREFIXES = ['/kiosk', '/login', '/owner/login', '/change-password', '/scan', '/admin', '/team', '/account', '/pending'] as const;

function isExemptPath(pathname: string): boolean {
  return EXEMPT_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function isFocusedFormControl(): boolean {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return el instanceof HTMLElement && el.isContentEditable;
}

function hasOpenOverlay(): boolean {
  return document.querySelector('dialog[open], [role="dialog"], [aria-modal="true"], #unified-search-panel, [data-idle-warning]') !== null;
}

function isPaused(pathname: string): boolean {
  return isExemptPath(pathname) || document.visibilityState !== 'visible' || !navigator.onLine || isFocusedFormControl() || hasOpenOverlay();
}

/** Resolves true once the picture is downloaded and decoded, false on an error or slow link. */
function preload(url: string, timeoutMs = 5000): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new window.Image();
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      resolve(ok);
    };
    const timer = window.setTimeout(() => finish(false), timeoutMs);
    img.onload = () => {
      const decoded = img.decode ? img.decode() : Promise.resolve();
      decoded.then(() => finish(true), () => finish(true));
    };
    img.onerror = () => finish(false);
    img.src = url;
  });
}

/** Watches for 5 minutes without a touch, then opens the showcase over the current screen. */
export function IdleShowcase() {
  const pathname = usePathname();
  const [payload, setPayload] = useState<ShowcasePayload | null>(null);

  const pathRef = useRef(pathname);
  const enabledRef = useRef(true);
  const idleMsRef = useRef(0);
  const lastTickRef = useRef(0);
  const busyRef = useRef(false);

  useEffect(() => {
    pathRef.current = pathname;
    idleMsRef.current = 0;
    lastTickRef.current = Date.now();
  }, [pathname]);

  const close = useCallback(() => {
    setPayload(null);
    busyRef.current = false;
    idleMsRef.current = 0;
    lastTickRef.current = Date.now();
  }, []);

  const open = useCallback(async () => {
    busyRef.current = true;
    flushDrafts();
    try {
      const res = await loadShowcase();
      if (!res.ok) throw new Error(res.error);
      const first = res.data.slides[0];
      if (first) await preload(first.url, 2500);
      if (idleMsRef.current < AUTO_KIOSK_MS - 1) throw new Error('active');
      setPayload(res.data);
    } catch {
      busyRef.current = false;
      idleMsRef.current = 0;
      lastTickRef.current = Date.now();
    }
  }, []);

  useEffect(() => {
    const syncPreference = () => {
      enabledRef.current = autoKioskOn();
      if (!enabledRef.current) idleMsRef.current = 0;
    };
    const resetIdle = () => {
      idleMsRef.current = 0;
      lastTickRef.current = Date.now();
    };
    const onVisibilityChange = () => {
      lastTickRef.current = Date.now();
    };

    syncPreference();
    lastTickRef.current = Date.now();

    const timer = window.setInterval(() => {
      const now = Date.now();
      const delta = Math.max(0, now - lastTickRef.current);
      lastTickRef.current = now;
      if (!enabledRef.current) {
        idleMsRef.current = 0;
        return;
      }
      if (busyRef.current) return;
      if (isPaused(pathRef.current)) return;
      idleMsRef.current += Math.min(delta, 5000);
      if (idleMsRef.current >= AUTO_KIOSK_MS) void open();
    }, 1000);

    const activityEvents = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;
    for (const name of activityEvents) window.addEventListener(name, resetIdle, { passive: true, capture: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('storage', syncPreference);
    window.addEventListener(AUTO_KIOSK_CHANGE_EVENT, syncPreference);
    return () => {
      window.clearInterval(timer);
      for (const name of activityEvents) window.removeEventListener(name, resetIdle, { capture: true });
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('storage', syncPreference);
      window.removeEventListener(AUTO_KIOSK_CHANGE_EVENT, syncPreference);
    };
  }, [open]);

  return <AnimatePresence>{payload ? <ShowcaseOverlay key="showcase" payload={payload} onWake={close} /> : null}</AnimatePresence>;
}

function ShowcaseOverlay({ payload, onWake }: { payload: ShowcasePayload; onWake: () => void }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [still, setStill] = useState(false);
  const theme = themeForView(payload.view);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setStill(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    rootRef.current?.focus({ preventScroll: true });
    let woken = false;
    const onKey = (e: KeyboardEvent) => {
      if (woken) return;
      woken = true;
      e.preventDefault();
      e.stopPropagation();
      onWake();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, [onWake]);

  useEffect(() => {
    let sentinel: WakeLockSentinel | null = null;
    let gone = false;
    const hold = async () => {
      if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
      try {
        sentinel = await navigator.wakeLock.request('screen');
        if (gone) void sentinel.release();
      } catch {
        /* battery saver or unsupported */
      }
    };
    void hold();
    document.addEventListener('visibilitychange', hold);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', hold);
      void sentinel?.release().catch(() => {});
    };
  }, []);

  return (
    <m.div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label="Showroom slideshow. Tap anywhere to return."
      tabIndex={-1}
      data-showcase
      data-cursor="explore"
      data-brand-theme={theme}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onWake();
      }}
      initial={{ opacity: still ? 1 : 0 }}
      animate={{ opacity: 1, transition: { duration: still ? 0 : 0.5, ease: EASE_ARCH } }}
      exit={{ opacity: 0, pointerEvents: 'none', transition: { duration: still ? 0 : 0.25, ease: EASE_ARCH } }}
      className="fixed inset-0 z-[55] cursor-pointer touch-none overflow-hidden overscroll-none bg-paper text-ink outline-none select-none"
    >
      {payload.slides.length ? (
        <Stage slides={payload.slides} view={payload.view} still={still} />
      ) : (
        <Ambient view={payload.view} />
      )}
    </m.div>
  );
}

/* ---------------------------------------------------------------- product stage */

function Stage({ slides, view, still }: { slides: ShowcaseSlide[]; view: BrandView; still: boolean }) {
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const slideStartRef = useRef(Date.now());

  const live = useMemo(() => slides.filter((s) => !failed.has(s.key)), [slides, failed]);
  const total = live.length;
  const slide = total ? live[index % total] : undefined;
  const next = total > 1 ? live[(index + 1) % total] : undefined;

  useEffect(() => {
    for (const offset of [1, 2]) {
      const s = live[(index + offset) % total];
      if (s && total > offset) void preload(s.url);
    }
  }, [index, live, total]);

  useEffect(() => {
    if (!next) return;
    let cancelled = false;
    const wait = Math.max(0, SHOWCASE_DWELL_MS - (Date.now() - slideStartRef.current));
    const timer = window.setTimeout(async () => {
      const ok = await preload(next.url);
      if (cancelled) return;
      if (ok) {
        slideStartRef.current = Date.now();
        setIndex((i) => i + 1);
      } else {
        setFailed((f) => new Set(f).add(next.key));
      }
    }, wait);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [next, index]);

  if (!slide) return <Ambient view={view} />;

  return (
    <>
      <AnimatePresence initial={false} mode="sync">
        <SlideLayer
          key={`${slide.key}-${index}`}
          slide={slide}
          still={still}
          onBroken={() => setFailed((f) => new Set(f).add(slide.key))}
        />
      </AnimatePresence>

      {total > 1 ? (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 h-[3px] bg-ink/10" aria-hidden>
          <span
            key={`${slide.key}-${index}`}
            className="showcase-progress block size-full bg-primary"
            style={{ ['--dwell' as string]: `${SHOWCASE_DWELL_MS}ms` }}
          />
        </div>
      ) : null}

      {/* Minimal floating wordmark only (zero "01 / 12" counter) */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center px-4 pt-[max(0.875rem,env(safe-area-inset-top))] sm:px-8 sm:pt-5 lg:px-10">
        <span translate="no" className="glass inline-flex h-9 items-center rounded-full border border-line/70 px-3.5 font-wordmark text-[12px] text-ink shadow-sheen sm:text-[13px]">
          INDFURN
        </span>
      </div>

      <TapPill>Tap anywhere to explore</TapPill>
    </>
  );
}

function TapPill({ children }: { children: string }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[max(1.25rem,env(safe-area-inset-bottom))] z-20 flex justify-center px-4">
      <span className="glass inline-flex h-11 items-center rounded-full border border-line/70 px-5 text-sm font-medium text-ink shadow-float">
        {children}
      </span>
    </div>
  );
}

function SlideLayer({
  slide,
  still,
  onBroken,
}: {
  slide: ShowcaseSlide;
  still: boolean;
  onBroken: () => void;
}) {
  const { transform: levellingTransform, inspectImage } = useSlideLevelling(slide.url);

  return (
    <m.figure
      initial={{ opacity: still ? 1 : 0 }}
      animate={{ opacity: 1, transition: { duration: still ? 0 : 0.65, ease: EASE_ARCH } }}
      exit={{ opacity: 0, transition: { duration: still ? 0 : 0.65, ease: EASE_ARCH } }}
      className={cn(
        'absolute inset-0 grid grid-cols-1 grid-rows-[minmax(0,50fr)_minmax(0,50fr)] bg-paper',
        'landscape:grid-cols-[minmax(0,62%)_minmax(0,38%)] landscape:grid-rows-1',
        'xl:grid-cols-[minmax(0,62%)_minmax(0,38%)] xl:grid-rows-1',
      )}
    >
      {/* Edge-to-edge frameless photo (identical to /kiosk) */}
      <div className="relative min-h-0 min-w-0 overflow-hidden bg-tint/35">
        <div
          style={!still ? { ['--dwell' as string]: `${SHOWCASE_DWELL_MS}ms` } : undefined}
          className="showcase-drift size-full will-change-transform"
        >
          <ProductPhoto
            src={slide.url}
            alt={slide.name}
            loading="eager"
            decoding="async"
            fetchPriority="high"
            draggable={false}
            imgStyle={levellingTransform !== 'none' ? { transform: levellingTransform } : undefined}
            onImageReady={inspectImage}
            onError={onBroken}
            className="size-full"
          />
        </div>
      </div>

      {/* Unboxed editorial info column, vertically centred cleanly even with zero specs */}
      <figcaption
        className={cn(
          'flex min-h-0 flex-col overflow-hidden px-5 pt-5 pb-[max(4.5rem,calc(env(safe-area-inset-bottom)+4rem))] sm:px-8 sm:pt-7',
          slide.highlights.length > 0 ? 'justify-start landscape:justify-center' : 'justify-center',
          'landscape:px-8 landscape:py-12 landscape:pb-24 lg:landscape:px-12 xl:px-16 2xl:px-20',
          'short:px-6 short:py-4 short:pb-16',
        )}
      >
        <div className="flex max-w-xl flex-col gap-2.5 sm:gap-4 landscape:gap-5 2xl:gap-6">
          <BrandLine slide={slide} />

          <h2 className="font-display line-clamp-3 text-[clamp(1.85rem,4.5vw,4.25rem)] leading-[1.1] text-balance text-ink">
            {slide.name}
          </h2>

          {slide.colours.length > 0 ? (
            <ul aria-label="Colours" className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {slide.colours.slice(0, 6).map((c) => (
                <li key={c.name} className="inline-flex items-center gap-2 text-xs font-medium text-ink-2 sm:text-sm">
                  <span
                    className="size-3.5 shrink-0 rounded-full ring-1 ring-ink/20 sm:size-4"
                    style={{ background: swatchBackground(c.hex, c.name) }}
                    aria-hidden
                  />
                  <span className="max-w-[11rem] truncate">{c.name}</span>
                </li>
              ))}
              {slide.colours.length > 6 ? (
                <li className="text-xs font-medium text-muted tabular-nums sm:text-sm">
                  +{slide.colours.length - 6} more
                </li>
              ) : null}
            </ul>
          ) : null}

          {slide.highlights.length > 0 ? (
            <dl className="mt-1 grid divide-y divide-line border-y border-line short:hidden">
              {slide.highlights.slice(0, 4).map((spec, idx) => (
                <div
                  key={spec.label}
                  className={cn(
                    'flex items-baseline justify-between gap-4 py-2 sm:py-2.5',
                    idx >= 2 && 'max-sm:portrait:hidden',
                  )}
                >
                  <dt className="shrink-0 text-xs text-muted sm:text-[13px]">{spec.label}</dt>
                  <dd className="line-clamp-2 text-right text-xs font-semibold text-ink sm:text-sm">
                    {spec.value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      </figcaption>
    </m.figure>
  );
}

/** VESLA and Wonderwud in their official wordmarks; General in type: the display face when large, the UI face in the small brand line. */
function BrandMark({ brand, className, large = false }: { brand: ShowcaseSlide['brand']; className?: string; large?: boolean }) {
  const name = BRAND_DISPLAY[brand].name;
  if (hasWordmark(brand)) {
    const h = brand === 'WESTLA' ? (large ? '[--wm-h:26px] sm:[--wm-h:32px]' : '[--wm-h:12px] xl:[--wm-h:14px]') : large ? '[--wm-h:34px] sm:[--wm-h:42px]' : '[--wm-h:15px] xl:[--wm-h:17px]';
    return <BrandWordmark brand={brand} align={large ? 'center' : 'left'} className={cn('text-ink', h)} />;
  }
  return (
    <span translate="no" className={cn(large ? 'font-display' : 'text-lg font-semibold', 'text-ink', className)}>
      {name}
    </span>
  );
}

function BrandLine({ slide }: { slide: ShowcaseSlide }) {
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className={cn('size-2 shrink-0 rounded-full', brandDot[slide.brand])} aria-hidden />
      <BrandMark brand={slide.brand} />
      {slide.category ? (
        <>
          <span className="h-3.5 w-px bg-line-strong" aria-hidden />
          <span className="text-sm font-medium text-ink-2">{slide.category}</span>
        </>
      ) : null}
    </p>
  );
}

/* ---------------------------------------------------------------- brand ambient screen */

function Ambient({ view }: { view: BrandView }) {
  const brand = view === 'WESTLA' ? 'WESTLA' : view === 'WONDERWOOD' ? 'WONDERWOOD' : view === 'GENERAL' ? 'GENERAL' : null;
  const tagline = brand ? BRAND_DISPLAY[brand].tagline : null;
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-paper px-6">
      <div className="flex w-full max-w-md flex-col items-center gap-5 px-8 py-12 text-center sm:max-w-lg">
        {brand ? (
          <BrandMark brand={brand} large className={brand === 'WESTLA' ? 'text-xl sm:text-2xl' : 'text-4xl sm:text-5xl'} />
        ) : (
          <span translate="no" className="font-wordmark pl-[0.2em] text-2xl text-ink sm:text-3xl">
            INDFURN
          </span>
        )}
        {tagline ? <p className="text-lg text-ink-2 sm:text-xl">{tagline}</p> : null}
        <span className="mt-1 inline-flex h-11 items-center rounded-full border border-line bg-surface px-5 text-sm font-medium text-ink shadow-contact">
          Tap anywhere to explore
        </span>
      </div>
    </div>
  );
}
