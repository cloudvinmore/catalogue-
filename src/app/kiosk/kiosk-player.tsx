'use client';

import { swatchBackground } from '@/lib/color-presets';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight, Maximize, Minimize, Pause, Play, SlidersHorizontal, X } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { lockSession } from '@/app/login/actions';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';
import { EASE_ARCH, GLIDE } from '@/components/motion/presets';
import { ProductPhoto } from '@/components/product-photo';
import { SlideshowSetupDialog } from '@/components/slideshow-setup-dialog';
import { brandDot } from '@/components/ui/badge';
import { formatBrandLabel, type BrandTheme } from '@/lib/catalogue-shared';
import { activityKey, IDLE_MS } from '@/lib/idle';
import { useSlideLevelling } from '@/lib/images/use-slide-levelling';
import {
  DEFAULT_KIOSK_SPEED_MS,
  KIOSK_RETURN_KEY,
  KIOSK_SPEED_PRESETS,
  type KioskBrandFilter,
  type KioskSpeedMs,
  type ShowcaseSlide,
} from '@/lib/kiosk-shared';
import { cn, safeNextPath } from '@/lib/utils';

/** Refresh signed Supabase media links and re-verify rights every 30 minutes while playing on a TV. */
const REFRESH_MS = 30 * 60 * 1000;
/** Fade out the floating glass control capsule after 3.5 seconds of inactivity. */
const CONTROLS_HIDE_MS = 3500;

const BRAND_ORDER: readonly KioskBrandFilter[] = ['ALL', 'WESTLA', 'WONDERWOOD', 'GENERAL'];
const BRAND_LABEL: Record<KioskBrandFilter, string> = {
  ALL: 'All',
  WESTLA: 'VESLA',
  WONDERWOOD: 'Wonderwud',
  GENERAL: 'General',
};

function themeForSlide(slide: ShowcaseSlide | undefined, filter: KioskBrandFilter): BrandTheme {
  const brand = slide ? slide.brand : filter;
  if (brand === 'WESTLA') return 'vesla';
  if (brand === 'WONDERWOOD') return 'wonderwud';
  return 'default';
}

/** A stored file keeps its path when its signed link changes, so the path (not the link) names it. */
const fileKey = (url: string) => url.split('?')[0];

/**
 * Every slide picture, fetched once into memory so the loop keeps playing when the Wi-Fi drops.
 * Memory only: nothing goes to disk or the service worker. Also enables same-origin canvas
 * inspection for automatic large-view levelling with zero extra network requests.
 */
function useMemoryImages(slides: ShowcaseSlide[]) {
  const cache = useRef(new Map<string, string>());
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const wanted = new Map(slides.map((s) => [fileKey(s.url), s.url]));
    for (const [key, held] of cache.current) {
      if (wanted.has(key)) continue;
      URL.revokeObjectURL(held);
      cache.current.delete(key);
    }

    const abort = new AbortController();
    const queue = [...wanted].filter(([key]) => !cache.current.has(key));
    const worker = async () => {
      for (let next = queue.shift(); next && !abort.signal.aborted; next = queue.shift()) {
        const [key, url] = next;
        try {
          const res = await fetch(url, { signal: abort.signal });
          if (!res.ok) continue;
          const blob = await res.blob();
          if (!abort.signal.aborted && !cache.current.has(key)) cache.current.set(key, URL.createObjectURL(blob));
        } catch {
          /* no connection: tried again on the next resync */
        }
      }
    };
    for (let i = 0; i < 4; i++) void worker();
    return () => abort.abort();
  }, [slides, attempt]);

  useEffect(() => {
    const held = cache.current;
    return () => {
      for (const url of held.values()) URL.revokeObjectURL(url);
      held.clear();
    };
  }, []);

  const sourceOf = useCallback((url: string) => cache.current.get(fileKey(url)) ?? url, []);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { sourceOf, retry };
}

/** `navigator.onLine` is true on Wi-Fi with no internet. A failed refresh would leave an error screen. */
async function serverReachable(): Promise<boolean> {
  if (!navigator.onLine) return false;
  try {
    const res = await fetch('/manifest.webmanifest', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    return res.ok;
  } catch {
    return false;
  }
}

export function KioskPlayer({
  userId,
  slides,
  multiBrand,
}: {
  userId: string;
  slides: ShowcaseSlide[];
  multiBrand: boolean;
}) {
  const router = useRouter();

  // Keep playing the current slides if a 30-minute refresh returns 0 slides.
  // Direct open with 0 slides renders the empty state with "Change filters" and "Exit slideshow".
  const [activeSlides, setActiveSlides] = useState<ShowcaseSlide[]>(slides);
  const [activeMultiBrand, setActiveMultiBrand] = useState<boolean>(multiBrand);

  useEffect(() => {
    if (slides.length > 0) {
      setActiveSlides(slides);
      setActiveMultiBrand(multiBrand);
    }
  }, [slides, multiBrand]);

  const [brandFilter, setBrandFilter] = useState<KioskBrandFilter>('ALL');
  const [speedMs, setSpeedMs] = useState<KioskSpeedMs>(DEFAULT_KIOSK_SPEED_MS);
  const [rawIndex, setRawIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [controlsPinned, setControlsPinned] = useState(false);
  const [still, setStill] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [progressEpoch, setProgressEpoch] = useState(0);
  const [setupOpen, setSetupOpen] = useState(false);
  const { sourceOf, retry: retryImages } = useMemoryImages(activeSlides);

  const presentBrands = useMemo<KioskBrandFilter[]>(() => {
    const set = new Set<KioskBrandFilter>(activeSlides.map((s) => s.brand));
    return BRAND_ORDER.filter((b) => b === 'ALL' || set.has(b));
  }, [activeSlides]);

  const showBrandSwitcher = activeMultiBrand && presentBrands.length > 2; // 'ALL' + >= 2 brands

  // If a refresh narrows available brands so the selected one disappears, fall back to ALL.
  useEffect(() => {
    if (brandFilter !== 'ALL' && !presentBrands.includes(brandFilter)) {
      setBrandFilter('ALL');
      setRawIndex(0);
    }
  }, [brandFilter, presentBrands]);

  const filteredSlides = useMemo(
    () => (brandFilter === 'ALL' ? activeSlides : activeSlides.filter((s) => s.brand === brandFilter)),
    [activeSlides, brandFilter],
  );

  const total = filteredSlides.length;
  const current = total ? ((rawIndex % total) + total) % total : 0;
  const slide = filteredSlides[current];
  const activeTheme = themeForSlide(slide, brandFilter);

  const hideTimerRef = useRef<number | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; ignored: boolean } | null>(null);
  const timerStateRef = useRef<{
    signature: string;
    remaining: number;
    startedAt: number | null;
  }>({ signature: '', remaining: speedMs, startedAt: null });

  const go = useCallback(
    (by: number) => {
      if (total < 1) return;
      setRawIndex((prev) => prev + by);
      setProgressEpoch((e) => e + 1);
    },
    [total],
  );

  const selectBrand = useCallback((next: KioskBrandFilter) => {
    setBrandFilter(next);
    setRawIndex(0);
    setProgressEpoch((e) => e + 1);
  }, []);

  const selectSpeed = useCallback((next: KioskSpeedMs) => {
    setSpeedMs(next);
    setProgressEpoch((e) => e + 1);
  }, []);

  const wakeControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (!controlsPinned) {
      hideTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
        hideTimerRef.current = null;
      }, CONTROLS_HIDE_MS);
    }
  }, [controlsPinned]);

  // Respect prefers-reduced-motion strictly.
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setStill(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  // Sync brand theme attribute onto <html> while the slideshow plays.
  useEffect(() => {
    document.documentElement.setAttribute('data-brand-theme', activeTheme);
  }, [activeTheme]);

  useEffect(
    () => () => {
      document.documentElement.removeAttribute('data-brand-theme');
    },
    [],
  );

  // Sync fullscreen button state with browser fullscreen changes.
  useEffect(() => {
    const sync = () => setIsFullscreen(Boolean(document.fullscreenElement));
    sync();
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  // Auto-hide floating control capsule after 3.5s of inactivity.
  useEffect(() => {
    wakeControls();
    const onMove = () => wakeControls();
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('touchstart', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('touchstart', onMove);
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    };
  }, [wakeControls]);

  // Decode neighbouring pictures ahead of the crossfade.
  useEffect(() => {
    if (total < 2) return;
    for (const offset of [1, 2, -1]) {
      const url = filteredSlides[(((current + offset) % total) + total) % total]?.url;
      if (!url) continue;
      const img = new window.Image();
      img.decoding = 'async';
      img.src = sourceOf(url);
      void img.decode?.().catch(() => {});
    }
  }, [current, total, filteredSlides, sourceOf]);

  const slideSignature = `${slide?.key ?? 'none'}|${brandFilter}|${speedMs}|${progressEpoch}`;
  const imageSrc = useMemo(() => (slide ? sourceOf(slide.url) : ''), [slide, sourceOf]);

  // Auto-advance timer synced to speedMs and pause state.
  useEffect(() => {
    if (timerStateRef.current.signature !== slideSignature) {
      timerStateRef.current = { signature: slideSignature, remaining: speedMs, startedAt: null };
    }
    if (total < 2 || !slide || paused) {
      if (timerStateRef.current.startedAt !== null) {
        const elapsed = Date.now() - timerStateRef.current.startedAt;
        timerStateRef.current.remaining = Math.max(120, timerStateRef.current.remaining - elapsed);
        timerStateRef.current.startedAt = null;
      }
      return;
    }

    const waitMs = Math.max(120, timerStateRef.current.remaining);
    timerStateRef.current.startedAt = Date.now();
    const id = window.setTimeout(() => {
      timerStateRef.current.startedAt = null;
      go(1);
    }, waitMs);

    return () => {
      window.clearTimeout(id);
      if (timerStateRef.current.startedAt !== null) {
        const elapsed = Date.now() - timerStateRef.current.startedAt;
        timerStateRef.current.remaining = Math.max(120, timerStateRef.current.remaining - elapsed);
        timerStateRef.current.startedAt = null;
      }
    };
  }, [slideSignature, total, slide, paused, speedMs, go]);

  // Refresh server payload / signed storage URLs every 30 minutes while running.
  useEffect(() => {
    let retryTimer: number | null = null;
    const resync = async () => {
      if (!(await serverReachable())) return false;
      retryImages();
      router.refresh();
      return true;
    };
    const onOnline = async (triesLeft = 3) => {
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      if (!(await resync()) && triesLeft > 1) retryTimer = window.setTimeout(() => void onOnline(triesLeft - 1), 10_000);
    };
    const listener = () => void onOnline();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void resync();
    }, REFRESH_MS);
    window.addEventListener('online', listener);
    return () => {
      window.clearInterval(timer);
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      window.removeEventListener('online', listener);
    };
  }, [router, retryImages]);

  // Keep showroom tablet / TV screen awake when supported.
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

  // Preserve the 30-minute security clock from the user's last app activity.
  useEffect(() => {
    const key = activityKey(userId);
    if (sessionStorage.getItem(key) === null) sessionStorage.setItem(key, String(Date.now()));
  }, [userId]);

  const exit = useCallback(async () => {
    if (leaving) return;
    setLeaving(true);
    setProblem(null);
    const back = safeNextPath(sessionStorage.getItem(KIOSK_RETURN_KEY) ?? '', '/');
    sessionStorage.removeItem(KIOSK_RETURN_KEY);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    const key = activityKey(userId);
    if (Date.now() - Number(sessionStorage.getItem(key)) < IDLE_MS) {
      sessionStorage.setItem(key, String(Date.now()));
      router.push(back);
      return;
    }
    try {
      const { redirect } = await lockSession(back, 'idle');
      sessionStorage.removeItem(key);
      window.location.assign(redirect);
    } catch {
      setLeaving(false);
      setProblem('No internet connection. Reconnect, then select Exit slideshow.');
    }
  }, [leaving, userId, router]);

  // Keyboard navigation: Left / Right / Space / Esc.
  useEffect(() => {
    if (setupOpen) return;
    const onKey = (e: KeyboardEvent) => {
      wakeControls();
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        go(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        go(1);
      } else if (e.key === ' ') {
        if (e.target instanceof HTMLElement && e.target.closest('button')) return;
        e.preventDefault();
        setPaused((p) => !p);
      } else if (e.key === 'Escape') {
        if (!document.fullscreenElement) {
          e.preventDefault();
          void exit();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setupOpen, go, exit, wakeControls]);

  const onTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    wakeControls();
    if (e.touches.length !== 1) return;
    const target = e.target as Element | null;
    const ignored = Boolean(target?.closest('[data-kiosk-controls]'));
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, ignored };
  };

  const onTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || start.ignored || total < 2 || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) > Math.abs(dy) + 10 && Math.abs(dx) > 48) {
      go(dx < 0 ? 1 : -1);
    }
  };

  // Direct open with zero matching slides: show calm empty state with "Change filters" and "Exit slideshow".
  if (activeSlides.length === 0) {
    return (
      <main
        data-brand-theme="default"
        className="fixed inset-0 flex flex-col items-center justify-center gap-6 overflow-hidden bg-paper px-6 text-center text-ink"
      >
        <h1 className="sr-only">Showroom slideshow</h1>
        <span translate="no" className="font-wordmark pl-[0.2em] text-base text-muted sm:text-lg">
          INDFURN
        </span>
        <p className="font-display text-3xl leading-[1.1] text-balance text-ink sm:text-4xl">
          No products match these filters.
        </p>
        {problem ? (
          <p role="alert" className="text-sm text-danger">
            {problem}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => setSetupOpen(true)}
            className="press-sm inline-flex h-11 items-center gap-2 rounded-full bg-primary px-6 text-sm font-semibold text-on-primary transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <SlidersHorizontal className="size-4" aria-hidden />
            Change filters
          </button>
          <button
            type="button"
            onClick={() => void exit()}
            disabled={leaving}
            className="press-sm inline-flex h-11 items-center gap-2 rounded-full border border-line bg-surface px-6 text-sm font-semibold text-ink transition-colors hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50"
          >
            <X className="size-4" aria-hidden />
            {leaving ? 'Leaving…' : 'Exit slideshow'}
          </button>
        </div>
        <SlideshowSetupDialog
          open={setupOpen}
          onClose={() => setSetupOpen(false)}
          onStarted={() => window.location.replace('/kiosk')}
        />
      </main>
    );
  }

  return (
    <main
      data-brand-theme={activeTheme}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onPointerDown={() => wakeControls()}
      className="fixed inset-0 overflow-hidden bg-paper text-ink transition-colors duration-300 select-none"
    >
      <h1 className="sr-only">Showroom slideshow</h1>

      {/* Single top hairline progress bar (respects reduced motion) */}
      {total > 1 && slide ? (
        <div className="pointer-events-none fixed inset-x-0 top-0 z-30 h-[3px] overflow-hidden bg-ink/10" aria-hidden>
          <span
            key={`top-${slideSignature}`}
            className="block size-full origin-left bg-primary"
            style={
              still
                ? { transform: 'scaleX(1)', opacity: 0.35 }
                : {
                    animationName: 'hero-progress',
                    animationDuration: `${speedMs}ms`,
                    animationTimingFunction: 'linear',
                    animationFillMode: 'forwards',
                    animationPlayState: paused ? 'paused' : 'running',
                  }
            }
          />
        </div>
      ) : null}

      {/* Minimal floating wordmark (no "Studio", no "01 / 12", no repeated brand pill) */}
      <header className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-center px-4 pt-[max(0.875rem,env(safe-area-inset-top))] sm:px-8 sm:pt-5 lg:px-10">
        <span
          translate="no"
          className="glass inline-flex h-9 items-center rounded-full border border-line/70 px-3.5 font-wordmark text-[12px] text-ink shadow-sheen sm:text-[13px]"
        >
          INDFURN
        </span>
      </header>

      {/* Edge-to-edge frameless stage (no nested boxes) */}
      <AnimatePresence initial={false} mode="sync">
        {slide ? (
          <KioskSlideView
            key={`${brandFilter}:${slide.key}`}
            slide={slide}
            imageSrc={imageSrc}
            slideSignature={slideSignature}
            speedMs={speedMs}
            paused={paused}
            still={still}
          />
        ) : null}
      </AnimatePresence>

      {/* Auto-hiding floating glass control capsule (all targets >= 44px, zero filter form) */}
      <AnimatePresence>
        {controlsVisible ? (
          <m.div
            key="kiosk-dock"
            data-kiosk-controls
            initial={{ opacity: 0, y: still ? 0 : 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: still ? 0 : 8 }}
            transition={{ duration: still ? 0 : 0.22, ease: EASE_ARCH }}
            onPointerEnter={() => {
              setControlsPinned(true);
              if (hideTimerRef.current !== null) {
                window.clearTimeout(hideTimerRef.current);
                hideTimerRef.current = null;
              }
            }}
            onPointerLeave={() => setControlsPinned(false)}
            onFocusCapture={() => {
              setControlsPinned(true);
              if (hideTimerRef.current !== null) {
                window.clearTimeout(hideTimerRef.current);
                hideTimerRef.current = null;
              }
            }}
            onBlurCapture={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setControlsPinned(false);
              }
            }}
            className="fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 mx-auto flex w-fit max-w-[calc(100vw-1.5rem)] flex-col items-center gap-2 sm:bottom-[max(1.25rem,env(safe-area-inset-bottom))]"
          >
            {problem ? (
              <p role="alert" className="glass rounded-full border border-danger/35 px-4 py-2 text-xs font-medium text-danger shadow-float">
                {problem}
              </p>
            ) : null}

            <div
              role="group"
              aria-label="Slideshow controls"
              className="glass flex flex-col items-center gap-1.5 rounded-panel border border-line/80 p-1.5 shadow-float lg:flex-row lg:gap-2 lg:rounded-full"
            >
              {/* Brand switcher (ONLY when active result holds > 1 brand) + Speed presets */}
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {showBrandSwitcher ? (
                  <div role="group" aria-label="Brand filter" translate="no" className="flex items-center rounded-full bg-tint/75 p-0.5">
                    {presentBrands.map((opt) => {
                      const active = brandFilter === opt;
                      return (
                        <button
                          key={opt}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            wakeControls();
                            selectBrand(opt);
                          }}
                          className={cn(
                            'press-sm relative isolate inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary sm:px-4',
                            active ? 'text-on-primary' : 'text-ink-2 hover:text-ink',
                          )}
                        >
                          {active ? (
                            <m.span
                              layoutId="kiosk-brand-pill"
                              transition={still ? { duration: 0 } : GLIDE}
                              className="absolute inset-0 -z-10 rounded-full bg-primary shadow-sm"
                              aria-hidden
                            />
                          ) : null}
                          {opt !== 'ALL' ? (
                            <span
                              className={cn(
                                'size-1.5 rounded-full transition-opacity',
                                brandDot[opt],
                                active && 'opacity-0',
                              )}
                              aria-hidden
                            />
                          ) : null}
                          {hasWordmark(opt) ? (
                            <BrandWordmark
                              brand={opt}
                              height={opt === 'WESTLA' ? '10px' : '12px'}
                              className={active ? 'text-on-primary' : 'text-ink'}
                            />
                          ) : (
                            BRAND_LABEL[opt]
                          )}
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                <div role="group" aria-label="Slide interval" className="flex items-center rounded-full bg-tint/75 p-0.5">
                  {KIOSK_SPEED_PRESETS.map((ms) => {
                    const active = speedMs === ms;
                    return (
                      <button
                        key={ms}
                        type="button"
                        aria-pressed={active}
                        aria-label={`${ms / 1000} seconds per slide`}
                        onClick={() => {
                          wakeControls();
                          selectSpeed(ms);
                        }}
                        className={cn(
                          'press-sm relative isolate inline-flex h-11 min-w-11 items-center justify-center rounded-full px-3 text-xs font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary',
                          active ? 'text-on-primary' : 'text-ink-2 hover:text-ink',
                        )}
                      >
                        {active ? (
                          <m.span
                            layoutId="kiosk-speed-pill"
                            transition={still ? { duration: 0 } : GLIDE}
                            className="absolute inset-0 -z-10 rounded-full bg-primary shadow-sm"
                            aria-hidden
                          />
                        ) : null}
                        {ms / 1000}s
                      </button>
                    );
                  })}
                </div>
              </div>

              <span className="hidden h-5 w-px bg-line-strong lg:block" aria-hidden />

              {/* Transport + Fullscreen + Exit (every button >= 44px) */}
              <div className="flex items-center gap-1">
                {total > 1 ? (
                  <>
                    <button
                      type="button"
                      aria-label="Previous slide"
                      onClick={() => {
                        wakeControls();
                        go(-1);
                      }}
                      className="press-sm flex size-11 items-center justify-center rounded-full text-ink transition-colors hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
                    >
                      <ChevronLeft className="size-5" aria-hidden />
                    </button>
                    <button
                      type="button"
                      aria-label={paused ? 'Play slideshow' : 'Pause slideshow'}
                      aria-pressed={paused}
                      onClick={() => {
                        wakeControls();
                        setPaused((p) => !p);
                      }}
                      className="press-sm flex size-11 items-center justify-center rounded-full bg-tint/85 text-ink transition-colors hover:bg-soft focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
                    >
                      {paused ? <Play className="size-5" aria-hidden /> : <Pause className="size-5" aria-hidden />}
                    </button>
                    <button
                      type="button"
                      aria-label="Next slide"
                      onClick={() => {
                        wakeControls();
                        go(1);
                      }}
                      className="press-sm flex size-11 items-center justify-center rounded-full text-ink transition-colors hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
                    >
                      <ChevronRight className="size-5" aria-hidden />
                    </button>
                  </>
                ) : null}

                <button
                  type="button"
                  aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
                  aria-pressed={isFullscreen}
                  onClick={() => {
                    wakeControls();
                    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
                    else void document.documentElement.requestFullscreen?.().catch(() => {});
                  }}
                  className="press-sm flex size-11 items-center justify-center rounded-full text-ink transition-colors hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
                >
                  {isFullscreen ? <Minimize className="size-5" aria-hidden /> : <Maximize className="size-5" aria-hidden />}
                </button>

                <button
                  type="button"
                  onClick={() => void exit()}
                  disabled={leaving}
                  className="press-sm ml-0.5 inline-flex h-11 items-center gap-1.5 rounded-full bg-primary px-5 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50"
                >
                  <X className="size-4" aria-hidden />
                  {leaving ? 'Leaving…' : 'Exit slideshow'}
                </button>
              </div>
            </div>
          </m.div>
        ) : null}
      </AnimatePresence>
    </main>
  );
}

/** One edge-to-edge frameless slide with clean crossfade, slow 100%→103% push-in, and large-view levelling. */
function KioskSlideView({
  slide,
  imageSrc,
  slideSignature,
  speedMs,
  paused,
  still,
}: {
  slide: ShowcaseSlide;
  imageSrc: string;
  slideSignature: string;
  speedMs: KioskSpeedMs;
  paused: boolean;
  still: boolean;
}) {
  const { transform: levellingTransform, inspectImage } = useSlideLevelling(imageSrc);

  const pushInStyle = !still
    ? {
        animationName: 'kiosk-ken-burns',
        animationDuration: `${speedMs}ms`,
        animationTimingFunction: 'linear',
        animationFillMode: 'forwards',
        animationPlayState: paused ? ('paused' as const) : ('running' as const),
      }
    : undefined;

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
      {/* Edge-to-edge photo (full height up to 62% width in landscape; full width on top in portrait) */}
      <div className="relative min-h-0 min-w-0 overflow-hidden bg-tint/35">
        <div
          key={`kb-${slideSignature}`}
          style={pushInStyle}
          className="kiosk-ken-burns size-full will-change-transform"
        >
          <ProductPhoto
            src={imageSrc}
            alt={slide.name}
            loading="eager"
            decoding="async"
            fetchPriority="high"
            draggable={false}
            imgStyle={levellingTransform !== 'none' ? { transform: levellingTransform } : undefined}
            onImageReady={inspectImage}
            className="size-full"
          />
        </div>
      </div>

      {/* Unboxed editorial info column, vertically centred cleanly even with zero specifications */}
      <figcaption
        className={cn(
          'flex min-h-0 flex-col overflow-hidden px-5 pt-5 pb-[max(4rem,env(safe-area-inset-bottom))] sm:px-8 sm:pt-7',
          slide.highlights.length > 0 ? 'justify-start landscape:justify-center' : 'justify-center',
          'landscape:px-8 landscape:py-12 landscape:pb-24 lg:landscape:px-12 xl:px-16 2xl:px-20',
          'short:px-6 short:py-4 short:pb-16',
        )}
      >
        <div className="flex max-w-xl flex-col gap-2.5 sm:gap-4 landscape:gap-5 2xl:gap-6">
          <div translate="no" className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className={cn('size-2 shrink-0 rounded-full', brandDot[slide.brand])} aria-hidden />
            {hasWordmark(slide.brand) ? (
              <BrandWordmark
                brand={slide.brand}
                className={cn('text-ink', slide.brand === 'WESTLA' ? '[--wm-h:12px] xl:[--wm-h:14px]' : '[--wm-h:15px] xl:[--wm-h:17px]')}
              />
            ) : (
              <span className="text-sm font-semibold text-ink">{formatBrandLabel(slide.brand)}</span>
            )}
            {slide.category ? (
              <>
                <span className="h-3.5 w-px bg-line-strong" aria-hidden />
                <span className="text-sm font-medium text-ink-2">{slide.category}</span>
              </>
            ) : null}
          </div>

          <h2 className="font-display line-clamp-3 text-[clamp(1.85rem,4.5vw,4.25rem)] leading-[1.1] text-balance text-ink">
            {slide.name}
          </h2>

          {slide.colours.length > 0 ? (
            <ul aria-label="Available colours" className="flex flex-wrap items-center gap-x-4 gap-y-2">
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
