'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { AnimatePresence, m } from 'motion/react';
import { loadShowcase } from '@/app/kiosk/actions';
import { flushDrafts } from '@/components/draft-keeper';
import { EASE_ARCH } from '@/components/motion/presets';
import { brandDot } from '@/components/ui/badge';
import { BRAND_DISPLAY, themeForView, type BrandView } from '@/lib/catalogue-shared';
import {
  AUTO_KIOSK_CHANGE_EVENT,
  AUTO_KIOSK_MS,
  autoKioskOn,
  SHOWCASE_DWELL_MS,
  type ShowcasePayload,
  type ShowcaseSlide,
} from '@/lib/kiosk-shared';
import { cn } from '@/lib/utils';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';

/*
 * The 5-minute idle showcase. An overlay on the screen that went quiet, not a page of its own: nothing is navigated, so the
 * screen underneath, its forms and Present mode's cookie and lock stay exactly as they were, and a tap just lifts the overlay.
 * Which products it shows is decided on the server from the session (loadShowcase), never sent from here. Price-free for everyone.
 * The 30-minute security clock (IdleLock) is separate: a tap on this overlay does not reset it (data-showcase).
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

/** Resolves true once the picture is downloaded and decoded (so a swap never flashes), false on an error or a slow link. */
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

/** Watches for 5 minutes without a touch, then opens the showcase over the current screen. Mounted only for people with view_catalogue. */
export function IdleShowcase() {
  const pathname = usePathname();
  const [payload, setPayload] = useState<ShowcasePayload | null>(null);

  const pathRef = useRef(pathname);
  const enabledRef = useRef(true);
  const idleMsRef = useRef(0);
  const lastTickRef = useRef(0);
  const busyRef = useRef(false); // loading or open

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
    flushDrafts(); // forms write their latest values first, as the 30-minute lock does
    try {
      const res = await loadShowcase();
      if (!res.ok) throw new Error(res.error);
      // Wait for the first picture so the overlay opens on a finished frame, never a blank one.
      const first = res.data.slides[0];
      if (first) await preload(first.url, 2500);
      // Someone touched the screen while it loaded: stay where they are.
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
  const theme = themeForView(payload.view);

  // Take focus so a key press wakes the screen instead of reaching the page underneath, and hand it back afterwards.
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

  // Keep the screen awake while it plays (tablets and TVs).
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
      // click, not pointerdown: the touch that wakes the screen must not land on the page that appears under it.
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onWake();
      }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.6, ease: EASE_ARCH } }}
      exit={{ opacity: 0, pointerEvents: 'none', transition: { duration: 0.28, ease: EASE_ARCH } }}
      className="fixed inset-0 z-[55] cursor-pointer touch-none overflow-hidden bg-paper text-ink outline-none select-none overscroll-none"
    >
      {payload.slides.length ? <Stage slides={payload.slides} view={payload.view} /> : <Ambient view={payload.view} />}
    </m.div>
  );
}

/* ---------------------------------------------------------------- product stage */

function Stage({ slides, view }: { slides: ShowcaseSlide[]; view: BrandView }) {
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const slideStartRef = useRef(Date.now());

  const live = useMemo(() => slides.filter((s) => !failed.has(s.key)), [slides, failed]);
  const total = live.length;
  const slide = total ? live[index % total] : undefined;
  const next = total > 1 ? live[(index + 1) % total] : undefined;
  const pos = total ? index % total : 0;

  // Warm the next two pictures while this one plays.
  useEffect(() => {
    for (const offset of [1, 2]) {
      const s = live[(index + offset) % total];
      if (s && total > offset) void preload(s.url);
    }
  }, [index, live, total]);

  // The loop: 0 → 1 → … → n-1 → 0. It only swaps once the next picture is decoded; a picture that will not load is dropped.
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
      <AnimatePresence mode="sync">
        <SlideLayer
          key={slide.key}
          slide={slide}
          onBroken={() => setFailed((f) => new Set(f).add(slide.key))}
        />
      </AnimatePresence>

      {total > 1 ? (
        <div className="absolute inset-x-0 top-0 z-10 h-0.5 bg-ink/10" aria-hidden>
          <span
            key={`${slide.key}-${index}`}
            className="showcase-progress block size-full bg-primary"
            style={{ ['--dwell' as string]: `${SHOWCASE_DWELL_MS}ms` }}
          />
        </div>
      ) : null}

      <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between px-4 pt-[max(1rem,env(safe-area-inset-top))] sm:px-8 lg:px-12">
        <span translate="no" className="glass inline-flex h-9 items-center rounded-full border border-line/70 px-4 font-wordmark text-[13px] text-ink shadow-sheen">
          INDFURN
        </span>
        {total > 1 ? (
          <span className="glass inline-flex h-9 items-center rounded-full border border-line/70 px-3.5 text-xs font-semibold tracking-[0.12em] text-ink tabular-nums shadow-sheen">
            {String(pos + 1).padStart(2, '0')} / {String(total).padStart(2, '0')}
          </span>
        ) : null}
      </div>

      <TapPill>Tap anywhere to explore</TapPill>
    </>
  );
}

function TapPill({ children }: { children: string }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[max(1.25rem,env(safe-area-inset-bottom))] z-10 flex justify-center px-4">
      <span className="glass inline-flex h-11 items-center rounded-full border border-line/70 px-5 text-sm font-medium text-ink shadow-float">
        {children}
      </span>
    </div>
  );
}

function SlideLayer({ slide, onBroken }: { slide: ShowcaseSlide; onBroken: () => void }) {
  return (
    <m.div
      className="absolute inset-0"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.9, ease: EASE_ARCH } }}
      exit={{ opacity: 0, transition: { duration: 0.9, ease: EASE_ARCH } }}
    >
      {/* The photo again, soft and large: the room it stands in. A wash of the palette keeps it light and the text readable. */}
      <img src={slide.url} alt="" aria-hidden width={1200} height={1200} draggable={false} className="absolute inset-0 size-full scale-125 object-cover blur-2xl saturate-[1.15]" />
      <div className="absolute inset-0 bg-paper/65" aria-hidden />

      <div
        className={cn(
          'relative grid size-full grid-rows-[minmax(0,1fr)_auto] gap-4 px-4 pt-[calc(env(safe-area-inset-top)+4rem)] pb-[calc(env(safe-area-inset-bottom)+4.75rem)] sm:px-8 lg:px-12',
          'landscape:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] landscape:grid-rows-1 landscape:items-center landscape:gap-8',
          'short:pt-14 short:pb-[calc(env(safe-area-inset-bottom)+4rem)]',
        )}
      >
        <div className="min-h-0 min-w-0 landscape:h-full">
          <img
            src={slide.url}
            alt={slide.name}
            width={1200}
            height={1200}
            draggable={false}
            decoding="async"
            fetchPriority="high"
            onError={onBroken}
            style={{ ['--dwell' as string]: `${SHOWCASE_DWELL_MS + 1800}ms` }}
            className="showcase-drift size-full object-contain will-change-transform"
          />
        </div>

        <m.aside
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0, transition: { duration: 0.75, delay: 0.35, ease: EASE_ARCH } }}
          className="glass mx-auto flex w-full max-w-xl flex-col gap-3 rounded-panel border border-line/70 p-5 shadow-float sm:gap-4 sm:p-7 landscape:mx-0 landscape:max-w-[30rem]"
        >
          <BrandLine slide={slide} />

          <h2 className="font-display line-clamp-3 text-[clamp(1.75rem,3.4vw,3.1rem)] leading-[1.03] font-semibold tracking-[-0.02em] text-balance text-ink">
            {slide.name}
          </h2>

          {slide.description ? (
            <p className="line-clamp-3 text-[15px] leading-relaxed text-pretty text-ink-2 short:hidden">{slide.description}</p>
          ) : null}

          {slide.highlights.length ? (
            <dl className="grid divide-y divide-line/70 border-y border-line/70">
              {slide.highlights.slice(0, 4).map((spec, i) => (
                <div key={spec.label} className={cn('flex items-baseline justify-between gap-4 py-2', i >= 3 && 'short:hidden', i >= 2 && 'max-sm:portrait:hidden')}>
                  <dt className="shrink-0 text-xs text-ink-2">{spec.label}</dt>
                  <dd className="line-clamp-2 text-right text-[13px] font-semibold text-ink">{spec.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}

          {slide.colours.length ? (
            <ul aria-label="Colours" className="flex flex-wrap gap-x-4 gap-y-2 short:hidden">
              {slide.colours.slice(0, 5).map((c) => (
                <li key={c.name} className="inline-flex items-center gap-2 text-xs font-medium text-ink-2">
                  <span className="size-4 shrink-0 rounded-full ring-1 ring-ink/20" style={{ background: c.hex ?? 'var(--tint)' }} aria-hidden />
                  <span className="max-w-[10rem] truncate">{c.name}</span>
                </li>
              ))}
              {slide.colours.length > 5 ? <li className="text-xs font-medium text-ink-2 tabular-nums">+{slide.colours.length - 5} more</li> : null}
            </ul>
          ) : null}
        </m.aside>
      </div>
    </m.div>
  );
}

/** VESLA and Wonderwud in their official wordmarks (ink on the light card); General in the serif (DESIGN.md). */
function BrandMark({ brand, className, large = false }: { brand: ShowcaseSlide['brand']; className?: string; large?: boolean }) {
  const name = BRAND_DISPLAY[brand].name;
  if (hasWordmark(brand)) {
    const h = brand === 'WESTLA' ? (large ? '[--wm-h:26px] sm:[--wm-h:32px]' : '[--wm-h:13px]') : large ? '[--wm-h:34px] sm:[--wm-h:42px]' : '[--wm-h:17px]';
    return <BrandWordmark brand={brand} align={large ? 'center' : 'left'} className={cn('text-ink', h)} />;
  }
  return (
    <span
      translate="no"
      className={cn('font-display text-lg font-medium text-ink', className)}
    >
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
          <span className="text-sm text-ink-2">{slide.category}</span>
        </>
      ) : null}
    </p>
  );
}

/* ---------------------------------------------------------------- brand ambient screen */

/** A pool with no complete product: the brand's own calm screen. Never another brand's product, never a half-finished card. */
function Ambient({ view }: { view: BrandView }) {
  const brand = view === 'WESTLA' ? 'WESTLA' : view === 'WONDERWOOD' ? 'WONDERWOOD' : view === 'GENERAL' ? 'GENERAL' : null;
  const tagline = brand ? BRAND_DISPLAY[brand].tagline : null;
  return (
    <div
      className="absolute inset-0 flex items-center justify-center px-6"
      style={{
        backgroundImage:
          'radial-gradient(110% 70% at 88% -8%, color-mix(in srgb, var(--primary) 9%, transparent), transparent 60%), radial-gradient(85% 55% at 10% 105%, color-mix(in srgb, var(--gold) 12%, transparent), transparent 64%)',
      }}
    >
      <div className="showcase-float glass flex w-full max-w-md flex-col items-center gap-5 rounded-panel border border-line/70 px-8 py-12 text-center shadow-float sm:max-w-lg sm:px-12 sm:py-16">
        {brand ? (
          <BrandMark brand={brand} large className={brand === 'WESTLA' ? 'text-xl sm:text-2xl' : 'text-4xl sm:text-5xl'} />
        ) : (
          <span translate="no" className="font-wordmark pl-[0.2em] text-2xl text-ink sm:text-3xl">
            INDFURN
          </span>
        )}
        {tagline ? <p className="font-display text-lg text-ink-2 italic sm:text-xl">{tagline}</p> : null}
        <span className="mt-1 inline-flex h-11 items-center rounded-full border border-line/70 bg-surface/70 px-5 text-sm font-medium text-ink">Tap anywhere to explore</span>
      </div>
    </div>
  );
}
