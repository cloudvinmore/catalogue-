'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight, Maximize, Minimize, Pause, Play, QrCode, Sparkles, X } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { lockSession } from '@/app/login/actions';
import { EASE_ARCH, GLIDE } from '@/components/motion/presets';
import { brandDot } from '@/components/ui/badge';
import { BRAND_DISPLAY, formatBrandLabel, type BrandTheme } from '@/lib/catalogue-shared';
import { activityKey, IDLE_MS } from '@/lib/idle';
import {
  DEFAULT_KIOSK_SPEED_MS,
  KIOSK_RETURN_KEY,
  KIOSK_SPEED_PRESETS,
  type KioskBrandFilter,
  type KioskSlide,
  type KioskSpeedMs,
} from '@/lib/kiosk-shared';
import { cn, safeNextPath } from '@/lib/utils';
import { formatKioskMobile, useVisitorQr, VisitorQrCard, VisitorQrSettings } from './visitor-qr';

/** Refresh signed Supabase media links and session periodically while playing on a showroom TV. */
const REFRESH_MS = 30 * 60 * 1000;
/** Fade out the floating glass control capsule after 3.5 seconds of inactivity. */
const CONTROLS_HIDE_MS = 3500;
/** Maximum story progress pills shown per chapter row so indicators stay legible on large decks. */
const STORY_WINDOW = 12;

const BRAND_FILTER_OPTIONS: { value: KioskBrandFilter; label: string; dotClass?: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'WESTLA', label: 'VESLA', dotClass: 'bg-brand-vesla' },
  { value: 'WONDERWOOD', label: 'Wonderwud', dotClass: 'bg-brand-wonderwud' },
];

const slideVariants = {
  enter: (direction: number) => ({
    x: direction >= 0 ? '100%' : '-100%',
    opacity: 0,
  }),
  center: {
    x: '0%',
    opacity: 1,
    transition: {
      x: { duration: 0.52, ease: EASE_ARCH },
      opacity: { duration: 0.36, ease: EASE_ARCH },
    },
  },
  exit: (direction: number) => ({
    x: direction >= 0 ? '-100%' : '100%',
    opacity: 0,
    transition: {
      x: { duration: 0.52, ease: EASE_ARCH },
      opacity: { duration: 0.3, ease: EASE_ARCH },
    },
  }),
};

const itemVariants = {
  hidden: { opacity: 0, y: 14 },
  visible: (step: number) => ({
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.42,
      delay: 0.06 * step,
      ease: EASE_ARCH,
    },
  }),
};

function themeForSlide(slide: KioskSlide | undefined, filter: KioskBrandFilter): BrandTheme {
  if (slide) {
    if (slide.brand === 'WESTLA') return 'vesla';
    if (slide.brand === 'WONDERWOOD') return 'wonderwud';
    return 'default';
  }
  if (filter === 'WESTLA') return 'vesla';
  if (filter === 'WONDERWOOD') return 'wonderwud';
  return 'default';
}

function slideImageUrl(slide: KioskSlide | undefined): string | null {
  if (!slide) return null;
  if (slide.kind === 'banner') return slide.media === 'video' ? slide.posterUrl : slide.url;
  return slide.url;
}

/** A stored file keeps its path when its signed link changes, so the path (not the link) names it. */
const fileKey = (url: string) => url.split('?')[0];

/**
 * Every slide picture, fetched once into memory so the loop keeps playing when the Wi-Fi drops. Memory only: nothing goes to disk or
 * the service worker. A picture that is not in memory yet plays from its signed link. `retry` asks again for the ones that failed.
 */
function useMemoryImages(slides: KioskSlide[]) {
  const cache = useRef(new Map<string, string>());
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const wanted = new Map<string, string>();
    for (const s of slides) {
      const url = slideImageUrl(s);
      if (url) wanted.set(fileKey(url), url);
    }
    // Replaced or removed since the last refresh: let it go.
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

/** `navigator.onLine` is true on a Wi-Fi with no internet. A failed refresh would leave the browser's error page on the screen. */
async function serverReachable(): Promise<boolean> {
  if (!navigator.onLine) return false;
  try {
    // The manifest is public, tiny and never cached by the service worker.
    const res = await fetch('/manifest.webmanifest', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    return res.ok;
  } catch {
    return false;
  }
}

export function KioskPlayer({ userId, slides, brandChoice }: { userId: string; slides: KioskSlide[]; brandChoice: boolean }) {
  const router = useRouter();
  const [brandFilter, setBrandFilter] = useState<KioskBrandFilter>('ALL');
  const [speedMs, setSpeedMs] = useState<KioskSpeedMs>(DEFAULT_KIOSK_SPEED_MS);
  const [[rawIndex, direction], setSlideNav] = useState<[number, number]>([0, 1]);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [controlsPinned, setControlsPinned] = useState(false);
  const [still, setStill] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [videoProgress, setVideoProgress] = useState(0);
  const [brokenVideos, setBrokenVideos] = useState<Set<string>>(() => new Set());
  const [progressEpoch, setProgressEpoch] = useState(0);
  const [visitorQr, saveVisitorQr] = useVisitorQr();
  const [qrSettingsOpen, setQrSettingsOpen] = useState(false);
  const { sourceOf, retry: retryImages } = useMemoryImages(slides);

  const filteredSlides = useMemo(
    () => (brandFilter === 'ALL' ? slides : slides.filter((s) => s.brand === brandFilter)),
    [slides, brandFilter],
  );

  const total = filteredSlides.length;
  const current = total ? ((rawIndex % total) + total) % total : 0;
  const slide = filteredSlides[current];
  const playsVideo = slide?.kind === 'banner' && slide.media === 'video' && !still && !brokenVideos.has(slide.key);
  const effectivelyPaused = paused || hovered;
  const activeTheme = themeForSlide(slide, brandFilter);

  const hideTimerRef = useRef<number | null>(null);
  const videoEndedDelayRef = useRef<number | null>(null);
  const videoStartedAtRef = useRef<number>(Date.now());
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; ignored: boolean } | null>(null);

  // Sync remaining slide timeout cleanly across pause / hover interruptions.
  const timerStateRef = useRef<{
    signature: string;
    remaining: number;
    startedAt: number | null;
  }>({ signature: '', remaining: speedMs, startedAt: null });

  const clearVideoDelay = useCallback(() => {
    if (videoEndedDelayRef.current !== null) {
      window.clearTimeout(videoEndedDelayRef.current);
      videoEndedDelayRef.current = null;
    }
  }, []);

  const go = useCallback(
    (by: number) => {
      if (total < 1) return;
      clearVideoDelay();
      setVideoProgress(0);
      setSlideNav(([prev]) => [prev + by, by >= 0 ? 1 : -1]);
      setProgressEpoch((e) => e + 1);
    },
    [total, clearVideoDelay],
  );

  const jumpTo = useCallback(
    (target: number) => {
      if (total < 1 || target === current) return;
      clearVideoDelay();
      setVideoProgress(0);
      const dir = target >= current ? 1 : -1;
      setSlideNav([target, dir]);
      setProgressEpoch((e) => e + 1);
    },
    [total, current, clearVideoDelay],
  );

  const selectBrand = useCallback(
    (next: KioskBrandFilter) => {
      clearVideoDelay();
      setVideoProgress(0);
      setBrandFilter(next);
      setSlideNav([0, 1]);
      setProgressEpoch((e) => e + 1);
    },
    [clearVideoDelay],
  );

  const selectSpeed = useCallback(
    (next: KioskSpeedMs) => {
      setSpeedMs(next);
      setProgressEpoch((e) => e + 1);
    },
    [],
  );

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

  // The form unmounts while focused, which fires no blur: unpin here or the capsule would stay on the screen.
  const closeQrSettings = useCallback(() => {
    setQrSettingsOpen(false);
    setControlsPinned(false);
  }, []);

  // Respect prefers-reduced-motion cleanly.
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setStill(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  // Sync brand theme attribute onto <html> while Kiosk is mounted so body / scrollbars match seamlessly.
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

  // Decode the neighbouring pictures ahead of the swipe.
  useEffect(() => {
    if (total < 2) return;
    for (const offset of [1, 2, -1]) {
      const url = slideImageUrl(filteredSlides[((current + offset) % total + total) % total]);
      if (!url) continue;
      const img = new window.Image();
      img.decoding = 'async';
      img.src = sourceOf(url);
      void img.decode?.().catch(() => {});
    }
  }, [current, total, filteredSlides, sourceOf]);

  // Image / product slide auto-advance timer synced to the exact speedMs and pause state.
  const slideSignature = `${slide?.key ?? 'none'}|${brandFilter}|${speedMs}|${progressEpoch}`;
  // Picked once per showing, so a picture arriving in memory never swaps the one on screen.
  const imageSrc = useMemo(() => {
    const url = slideImageUrl(slide);
    return url ? sourceOf(url) : '';
  }, [slide, sourceOf]);
  useEffect(() => {
    if (timerStateRef.current.signature !== slideSignature) {
      timerStateRef.current = { signature: slideSignature, remaining: speedMs, startedAt: null };
    }
    if (total < 2 || !slide || playsVideo || effectivelyPaused) {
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
  }, [slideSignature, total, slide, playsVideo, effectivelyPaused, speedMs, go]);

  // Video playback sync + stall safety fallback.
  useEffect(() => {
    clearVideoDelay();
    if (!playsVideo) return;
    videoStartedAtRef.current = Date.now();
    const v = videoElRef.current;
    if (v) {
      if (effectivelyPaused) v.pause();
      else void v.play().catch((e: Error) => e.name === 'NotAllowedError' && setStill(true));
    }
    if (total < 2 || effectivelyPaused) return;
    const watchdog = window.setTimeout(() => go(1), Math.max(speedMs * 4, 30_000));
    return () => {
      window.clearTimeout(watchdog);
      clearVideoDelay();
    };
  }, [playsVideo, slide?.key, effectivelyPaused, total, speedMs, go, clearVideoDelay]);

  // Refresh server payload / signed storage URLs every 30 minutes while running. Offline it is skipped and the loop plays on from
  // memory; when the connection returns the screen catches up by itself.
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
      setBrokenVideos((prev) => (prev.size ? new Set() : prev));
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

  // Preserve the 30-minute security clock from the user's last app activity (touches inside Kiosk do not reset it).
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
      setProblem('No connection. Reconnect, then press Exit again.');
    }
  }, [leaving, userId, router]);

  // Keyboard navigation: Left / Right / Space / Esc.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      wakeControls();
      if (qrSettingsOpen && e.key === 'Escape') {
        e.preventDefault();
        closeQrSettings();
        return;
      }
      if (e.target instanceof HTMLElement && e.target.closest('form')) return; // typing, not a kiosk shortcut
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
  }, [go, exit, wakeControls, qrSettingsOpen, closeQrSettings]);

  const handleVideoEnded = () => {
    if (total < 2) return;
    const elapsed = Date.now() - videoStartedAtRef.current;
    if (elapsed >= speedMs) {
      go(1);
      return;
    }
    clearVideoDelay();
    videoEndedDelayRef.current = window.setTimeout(() => go(1), speedMs - elapsed);
  };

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

  // Story-style segmented progress window (all slides when <= 12, else a clean 12-pill chapter).
  const chapterStart = total > STORY_WINDOW ? Math.floor(current / STORY_WINDOW) * STORY_WINDOW : 0;
  const chapterCount = total ? Math.min(STORY_WINDOW, total - chapterStart) : 0;

  const brandMeta = slide ? BRAND_DISPLAY[slide.brand] : null;
  const slideCounter = total ? `${String(current + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}` : '00 / 00';
  const kenBurnsStyle =
    !still && total > 0
      ? {
          animationName: 'kiosk-ken-burns',
          animationDuration: `${speedMs}ms`,
          animationTimingFunction: 'linear',
          animationFillMode: 'forwards',
          animationPlayState: effectivelyPaused ? ('paused' as const) : ('running' as const),
        }
      : undefined;

  return (
    <main
      data-brand-theme={activeTheme}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onPointerDown={() => wakeControls()}
      className="fixed inset-0 flex flex-col overflow-hidden bg-paper text-ink transition-colors duration-300 select-none"
      style={{
        backgroundImage:
          'radial-gradient(110% 70% at 88% -8%, color-mix(in srgb, var(--primary) 7%, transparent), transparent 60%), radial-gradient(85% 55% at 10% 105%, color-mix(in srgb, var(--gold) 10%, transparent), transparent 64%)',
      }}
    >
      <h1 className="sr-only">Showroom Kiosk</h1>

      {/* Top 3px live hairline progress bar */}
      <div className="relative z-30 h-[3px] w-full shrink-0 overflow-hidden bg-line/65" aria-hidden>
        {total > 1 && slide ? (
          playsVideo ? (
            <span
              className="block size-full origin-left bg-primary transition-transform duration-200 ease-linear"
              style={{ transform: `scaleX(${videoProgress})` }}
            />
          ) : (
            <span
              key={`top-${slideSignature}`}
              className="block size-full origin-left bg-primary"
              style={
                still
                  ? { transform: 'scaleX(1)', opacity: 0.45 }
                  : {
                      animationName: 'hero-progress',
                      animationDuration: `${speedMs}ms`,
                      animationTimingFunction: 'linear',
                      animationFillMode: 'forwards',
                      animationPlayState: effectivelyPaused ? 'paused' : 'running',
                    }
              }
            />
          )
        ) : total === 1 ? (
          <span className="block size-full bg-primary/50" />
        ) : null}
      </div>

      {/* Top Masthead Rail */}
      <header className="relative z-20 mx-auto flex w-full max-w-[1440px] shrink-0 items-center justify-between gap-3 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2 sm:px-8 sm:pt-5 sm:pb-3 lg:px-12">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <span translate="no" className="font-wordmark text-[15px] text-ink sm:text-[18px]">
            INDFURN
          </span>
          <span className="h-3.5 w-px bg-line-strong" aria-hidden />
          <span translate="no" className="micro text-muted">
            Studio
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          {slide ? (
            <div
              translate="no"
              className="hidden items-center gap-2 rounded-full border border-line bg-surface/85 px-3.5 py-1.5 shadow-contact sm:inline-flex"
            >
              <span className={cn('size-2 rounded-full', brandDot[slide.brand])} aria-hidden />
              <span className="micro text-ink">{formatBrandLabel(slide.brand)}</span>
              {brandMeta?.tagline ? (
                <span className="micro hidden text-muted md:inline">· {brandMeta.tagline}</span>
              ) : slide.kind === 'banner' ? (
                <span className="micro hidden text-muted md:inline">· {slide.media === 'video' ? 'Showroom film' : 'Collection'}</span>
              ) : null}
            </div>
          ) : null}

          <span
            aria-live="polite"
            className="inline-flex h-8 items-center rounded-full border border-line bg-surface/85 px-3 text-xs font-semibold tracking-[0.12em] text-ink-2 tabular-nums shadow-contact"
          >
            {slideCounter}
          </span>
        </div>
      </header>

      {/* Main Editorial Stage */}
      <div className="relative mx-auto flex min-h-0 w-full max-w-[1440px] flex-1 flex-col px-4 pt-1 pb-10 sm:px-8 sm:pb-12 lg:px-12 lg:pb-14">
        <div
          className="relative min-h-0 flex-1 overflow-hidden"
          onPointerEnter={(e) => {
            if (e.pointerType === 'mouse') setHovered(true);
          }}
          onPointerLeave={(e) => {
            if (e.pointerType === 'mouse') setHovered(false);
          }}
        >
          {slide ? (
            <AnimatePresence initial={false} mode="popLayout" custom={direction}>
              <m.div
                key={`${brandFilter}:${slide.key}`}
                custom={direction}
                variants={slideVariants}
                initial="enter"
                animate="center"
                exit="exit"
                className="absolute inset-0 flex flex-col"
              >
                {slide.kind === 'banner' ? (
                  <figure className="relative flex min-h-0 flex-1 overflow-hidden rounded-gallery border border-line bg-surface shadow-lift">
                    {playsVideo ? (
                      <video
                        ref={videoElRef}
                        src={slide.url}
                        poster={slide.posterUrl ? imageSrc : undefined}
                        muted
                        playsInline
                        autoPlay
                        loop={total === 1}
                        disablePictureInPicture
                        onTimeUpdate={(e) => {
                          const v = e.currentTarget;
                          if (v.duration > 0) setVideoProgress(v.currentTime / v.duration);
                        }}
                        onEnded={handleVideoEnded}
                        onError={() => {
                          setBrokenVideos((prev) => new Set(prev).add(slide.key));
                          if (total > 1) go(1);
                        }}
                        aria-label="Showroom film"
                        style={{ objectPosition: `${slide.fx}% ${slide.fy}%` }}
                        className="size-full object-cover"
                      />
                    ) : slide.media === 'video' && !slide.posterUrl ? (
                      <div className="flex size-full flex-col items-center justify-center gap-3 bg-tint/70 p-8 text-center">
                        <span translate="no" className="font-display text-3xl font-semibold text-ink sm:text-5xl">
                          {formatBrandLabel(slide.brand)}
                        </span>
                        {brandMeta?.tagline ? <p className="micro text-muted">{brandMeta.tagline}</p> : null}
                      </div>
                    ) : (
                      <div className="size-full overflow-hidden">
                        <img
                          key={`kb-${slideSignature}`}
                          src={imageSrc}
                          alt={`${formatBrandLabel(slide.brand)} showroom showcase`}
                          width={1600}
                          height={900}
                          fetchPriority="high"
                          decoding="async"
                          draggable={false}
                          style={{
                            objectPosition: `${slide.fx}% ${slide.fy}%`,
                            ...kenBurnsStyle,
                          }}
                          className="kiosk-ken-burns size-full object-cover will-change-transform"
                        />
                      </div>
                    )}

                    {/* Minimal architectural caption pill over banner media */}
                    <figcaption className="glass-scrim pointer-events-none absolute bottom-4 left-4 flex items-center gap-2.5 rounded-full px-4 py-2 text-on-scrim sm:bottom-6 sm:left-6">
                      <Sparkles className="size-3.5 text-on-scrim/85" aria-hidden />
                      <span translate="no" className="text-xs font-semibold tracking-[0.04em]">
                        {formatBrandLabel(slide.brand)}
                        {brandMeta?.tagline ? ` · ${brandMeta.tagline}` : ' · Featured Collection'}
                      </span>
                    </figcaption>
                  </figure>
                ) : (
                  <figure className="relative grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,58fr)_minmax(0,42fr)] gap-3 md:grid-cols-[minmax(0,1.42fr)_minmax(0,1fr)] md:grid-rows-1 md:items-center md:gap-8 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:gap-12">
                    {/* Hero Visual Stage (~60% wide on desktop/tablet, 58% tall on portrait phone) */}
                    <div className="relative h-full min-h-0 w-full overflow-hidden rounded-gallery border border-line bg-surface p-3 shadow-lift sm:p-5 md:max-h-[min(78dvh,780px)] md:p-7 lg:p-9">
                      <div className="size-full overflow-hidden rounded-[calc(var(--radius-gallery)-10px)] bg-tint/45">
                        <img
                          key={`kb-${slideSignature}`}
                          src={imageSrc}
                          alt={slide.name}
                          width={1200}
                          height={1200}
                          fetchPriority="high"
                          decoding="async"
                          draggable={false}
                          style={kenBurnsStyle}
                          className="kiosk-ken-burns size-full object-contain p-2 will-change-transform sm:p-4"
                        />
                      </div>
                    </div>

                    {/* Animated Editorial Info Panel (~40% wide on desktop/tablet, bottom editorial block on portrait phone) */}
                    <figcaption className="flex min-h-0 flex-col md:h-full md:gap-3">
                      <div className="flex min-h-0 flex-1 flex-col justify-start gap-2.5 overflow-hidden px-1 md:justify-center md:gap-5 md:px-0">
                        {/* 1. Brand & Category eyebrow pill */}
                        <m.div custom={0} variants={itemVariants} initial="hidden" animate="visible" className="flex flex-wrap items-center gap-2">
                          <span
                            translate="no"
                            className="inline-flex w-fit items-center gap-2 rounded-full border border-line bg-surface/90 px-3 py-1 text-xs font-semibold text-ink-2 shadow-contact sm:px-3.5 sm:py-1.5"
                          >
                            <span className={cn('size-2 rounded-full', brandDot[slide.brand])} aria-hidden />
                            <span>{formatBrandLabel(slide.brand)}</span>
                            {slide.category ? <span className="text-muted">· {slide.category}</span> : null}
                          </span>
                          {slide.subBrand ? (
                            <span translate="no" className="micro rounded-full border border-line bg-tint/70 px-2.5 py-1 text-muted">
                              {slide.subBrand}
                            </span>
                          ) : null}
                        </m.div>

                        {/* 2. Product Name */}
                        <m.h2
                          custom={1}
                          variants={itemVariants}
                          initial="hidden"
                          animate="visible"
                          className={cn(
                            'font-display line-clamp-2 text-3xl leading-[1.03] font-semibold tracking-[-0.03em] text-balance text-ink sm:text-5xl md:text-[clamp(2.25rem,3.8vw,3.75rem)]',
                            // The QR takes room at the bottom of the column: two lines of name, not three.
                            !visitorQr.on && 'md:line-clamp-3',
                          )}
                        >
                          {slide.name}
                        </m.h2>

                        {/* 3. Tactile Available Finishes row (no SKU noise, no prices) */}
                        {slide.colours.length > 0 ? (
                          <m.div custom={2} variants={itemVariants} initial="hidden" animate="visible" className="flex flex-col gap-1.5 sm:gap-2">
                            <p className="micro text-muted">
                              Available finishes{' '}
                              <span className="text-ink-2 tabular-nums">({slide.colours.length})</span>
                            </p>
                            <ul aria-label="Available finishes" className="flex flex-wrap gap-1.5 sm:gap-2">
                              {slide.colours.slice(0, 6).map((c, i) => (
                                <li
                                  key={`${c.name}-${i}`}
                                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface/90 px-2.5 py-1 text-xs font-medium text-ink-2 shadow-contact sm:gap-2 sm:px-3 sm:py-1.5 sm:text-[13px]"
                                >
                                  <span
                                    className="size-3.5 shrink-0 rounded-full ring-1 ring-ink/20 ring-offset-2 ring-offset-surface sm:size-4"
                                    style={{ background: c.hex ?? 'var(--tint)' }}
                                    aria-hidden
                                  />
                                  <span className="max-w-[11rem] truncate">{c.name}</span>
                                </li>
                              ))}
                              {slide.colours.length > 6 ? (
                                <li className="inline-flex items-center rounded-full border border-line bg-tint/70 px-2.5 py-1 text-xs font-medium text-muted tabular-nums">
                                  +{slide.colours.length - 6} more
                                </li>
                              ) : null}
                            </ul>
                          </m.div>
                        ) : null}

                        {/* 4. Crisp hairline Key Spec Chips (Dimensions, Material, Finish, Warranty — max 4) */}
                        {slide.highlights.length > 0 ? (
                          <m.dl
                            custom={3}
                            variants={itemVariants}
                            initial="hidden"
                            animate="visible"
                            className="grid grid-cols-2 gap-2 border-t border-line pt-2.5 sm:gap-2.5 sm:pt-4"
                          >
                            {slide.highlights.slice(0, 4).map((spec, idx) => (
                              <div
                                key={spec.label}
                                className={cn(
                                  'rounded-card border border-line bg-surface/85 px-3 py-2 shadow-contact sm:px-3.5 sm:py-2.5',
                                  idx >= 2 && (visitorQr.on ? 'hidden [@media(min-height:900px)]:sm:block' : 'hidden sm:block'),
                                )}
                              >
                                <dt className="micro truncate text-muted">{spec.label}</dt>
                                <dd className="mt-0.5 line-clamp-1 text-xs font-semibold text-ink sm:line-clamp-2 sm:text-[13px]">
                                  {spec.value}
                                </dd>
                              </div>
                            ))}
                          </m.dl>
                        ) : null}
                      </div>
                      {/* Corner card: its own space under the details from md, over the photo's corner on a phone. */}
                      {visitorQr.on ? (
                        <VisitorQrCard
                          qr={visitorQr}
                          name={slide.name}
                          sku={slide.sku}
                          className="absolute right-2 bottom-[calc(42%+1rem)] md:static md:self-end"
                        />
                      ) : null}
                    </figcaption>
                  </figure>
                )}
              </m.div>
            </AnimatePresence>
          ) : (
            <div className="flex size-full flex-col items-center justify-center gap-4 rounded-gallery border border-line bg-surface/80 p-8 text-center shadow-contact">
              <p className="font-display text-2xl font-medium text-ink sm:text-3xl">
                {brandFilter === 'ALL' ? 'No product photos to show yet.' : `No ${formatBrandLabel(brandFilter)} photos to show yet.`}
              </p>
              {brandFilter !== 'ALL' ? (
                <button
                  type="button"
                  onClick={() => selectBrand('ALL')}
                  className="press-sm inline-flex h-11 items-center rounded-full bg-primary px-6 text-sm font-semibold text-on-primary hover:bg-primary-hover"
                >
                  Show all brands
                </button>
              ) : null}
            </div>
          )}
        </div>
      </div>

      {/* Bottom segmented story-style progress pills */}
      {total > 1 ? (
        <div
          role="tablist"
          aria-label="Slide progress"
          data-kiosk-controls
          className="fixed inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 mx-auto flex w-full max-w-md items-center gap-1.5 px-6 sm:max-w-lg"
        >
          {Array.from({ length: chapterCount }, (_, offset) => {
            const idx = chapterStart + offset;
            const completed = idx < current;
            const active = idx === current;
            return (
              <button
                key={idx}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={`Show slide ${idx + 1} of ${total}`}
                onClick={() => {
                  wakeControls();
                  jumpTo(idx);
                }}
                className="group flex h-7 flex-1 items-center rounded-full focus-visible:outline-2 focus-visible:outline-primary"
              >
                <span className="relative block h-1 w-full overflow-hidden rounded-full bg-line-strong/65 transition-colors group-hover:bg-line-strong">
                  {completed ? (
                    <span className="block size-full rounded-full bg-primary" />
                  ) : active && playsVideo ? (
                    <span
                      className="block size-full origin-left rounded-full bg-primary transition-transform duration-200 ease-linear"
                      style={{ transform: `scaleX(${videoProgress})` }}
                    />
                  ) : active ? (
                    <span
                      key={`seg-${slideSignature}`}
                      className="block size-full origin-left rounded-full bg-primary"
                      style={
                        still
                          ? { transform: 'scaleX(1)' }
                          : {
                              animationName: 'hero-progress',
                              animationDuration: `${speedMs}ms`,
                              animationTimingFunction: 'linear',
                              animationFillMode: 'forwards',
                              animationPlayState: effectivelyPaused ? 'paused' : 'running',
                            }
                      }
                    />
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Auto-hiding floating glass control capsule */}
      <AnimatePresence>
        {controlsVisible || qrSettingsOpen ? (
          <m.div
            key="kiosk-dock"
            data-kiosk-controls
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.24, ease: EASE_ARCH }}
            onPointerEnter={() => {
              setControlsPinned(true);
              if (hideTimerRef.current !== null) {
                window.clearTimeout(hideTimerRef.current);
                hideTimerRef.current = null;
              }
            }}
            onPointerLeave={() => {
              setControlsPinned(false);
            }}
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
            className="fixed inset-x-0 bottom-[max(2.75rem,calc(env(safe-area-inset-bottom)+2.25rem))] z-40 mx-auto flex w-fit max-w-[calc(100vw-1.5rem)] flex-col items-center gap-2"
          >
            {problem ? (
              <p role="alert" className="glass rounded-full border border-danger/35 px-4 py-2 text-xs font-medium text-danger shadow-float">
                {problem}
              </p>
            ) : null}

            {qrSettingsOpen ? <VisitorQrSettings value={visitorQr} onSave={saveVisitorQr} onClose={closeQrSettings} /> : null}

            <div
              role="group"
              aria-label="Kiosk controls"
              className="glass flex flex-col items-center gap-1.5 rounded-gallery border border-line/80 p-1.5 shadow-float lg:flex-row lg:gap-2 lg:rounded-full"
            >
              {/* Row / Cluster 1: Brand filter + Speed preset */}
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {brandChoice ? (
                  <div role="group" aria-label="Brand filter" translate="no" className="flex items-center rounded-full bg-tint/75 p-0.5">
                    {BRAND_FILTER_OPTIONS.map((opt) => {
                      const active = brandFilter === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            wakeControls();
                            selectBrand(opt.value);
                          }}
                          className={cn(
                            'press-sm hit-44 relative isolate inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors sm:h-9 sm:px-3.5',
                            active ? 'text-on-primary' : 'text-ink-2 hover:text-ink',
                          )}
                        >
                          {active ? (
                            <m.span layoutId="kiosk-brand-pill" transition={GLIDE} className="absolute inset-0 -z-10 rounded-full bg-primary shadow-sm" aria-hidden />
                          ) : null}
                          {opt.dotClass ? (
                            <span className={cn('size-1.5 rounded-full transition-opacity', opt.dotClass, active && 'opacity-0')} aria-hidden />
                          ) : null}
                          {opt.label}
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
                          'press-sm hit-44 relative isolate inline-flex h-8 items-center rounded-full px-2.5 text-xs font-semibold tabular-nums transition-colors sm:h-9 sm:px-3',
                          active ? 'text-on-primary' : 'text-ink-2 hover:text-ink',
                        )}
                      >
                        {active ? (
                          <m.span layoutId="kiosk-speed-pill" transition={GLIDE} className="absolute inset-0 -z-10 rounded-full bg-primary shadow-sm" aria-hidden />
                        ) : null}
                        {ms / 1000}s
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  aria-expanded={qrSettingsOpen}
                  aria-label={visitorQr.on ? `Visitor QR on, WhatsApp ${formatKioskMobile(visitorQr.phone)}. Change` : 'Set up the visitor QR'}
                  onClick={() => {
                    wakeControls();
                    setQrSettingsOpen((open) => !open);
                  }}
                  className="press-sm hit-44 inline-flex h-9 items-center gap-1.5 rounded-full bg-tint/75 px-3 text-xs font-semibold whitespace-nowrap text-ink-2 tabular-nums transition-colors hover:text-ink sm:h-10"
                >
                  <QrCode className="size-4" aria-hidden />
                  {visitorQr.on ? formatKioskMobile(visitorQr.phone) : 'Visitor QR'}
                </button>
              </div>

              <span className="hidden h-5 w-px bg-line-strong lg:block" aria-hidden />

              {/* Row / Cluster 2: Transport + Fullscreen + Exit */}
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
                      className="press-sm flex size-10 items-center justify-center rounded-full text-ink transition-colors hover:bg-tint"
                    >
                      <ChevronLeft className="size-[18px]" aria-hidden />
                    </button>
                    <button
                      type="button"
                      aria-label={paused ? 'Play slideshow' : 'Pause slideshow'}
                      aria-pressed={paused}
                      onClick={() => {
                        wakeControls();
                        setPaused((p) => !p);
                      }}
                      className="press-sm flex size-10 items-center justify-center rounded-full bg-tint/85 text-ink transition-colors hover:bg-soft"
                    >
                      {paused ? <Play className="size-[18px]" aria-hidden /> : <Pause className="size-[18px]" aria-hidden />}
                    </button>
                    <button
                      type="button"
                      aria-label="Next slide"
                      onClick={() => {
                        wakeControls();
                        go(1);
                      }}
                      className="press-sm flex size-10 items-center justify-center rounded-full text-ink transition-colors hover:bg-tint"
                    >
                      <ChevronRight className="size-[18px]" aria-hidden />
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
                  className="press-sm flex size-10 items-center justify-center rounded-full text-ink transition-colors hover:bg-tint"
                >
                  {isFullscreen ? <Minimize className="size-[18px]" aria-hidden /> : <Maximize className="size-[18px]" aria-hidden />}
                </button>

                <button
                  type="button"
                  onClick={() => void exit()}
                  disabled={leaving}
                  className="press-sm ml-0.5 inline-flex h-10 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-50"
                >
                  <X className="size-4" aria-hidden />
                  {leaving ? 'Leaving…' : 'Exit Kiosk'}
                </button>
              </div>
            </div>
          </m.div>
        ) : null}
      </AnimatePresence>
    </main>
  );
}
