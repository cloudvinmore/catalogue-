'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Grid3x3, Loader2, Move, Pause } from 'lucide-react';
import { focalPosition, heroStageHeight, type HeroBreakpoint } from '@/lib/catalogue-shared';
import { FILTER_ON, TRAY } from '@/components/ui/pill-styles';
import { cn } from '@/lib/utils';
import type { BannerSlideItem } from './banner-manager';
import { OFFLINE_ERROR } from '@/lib/net-action';

/**
 * A typical screen per size: the hero's width there and the viewport height its `vh` limits read from.
 * Tablet is a portrait iPad; desktop a 1440 x 900 window, where the hero spans the 1344 px page canvas.
 */
const SCREENS: Record<HeroBreakpoint, { label: string; width: number; viewportH: number }> = {
  phone: { label: 'Phone', width: 343, viewportH: 812 },
  tablet: { label: 'Tablet', width: 704, viewportH: 1024 },
  desktop: { label: 'Desktop', width: 1344, viewportH: 900 },
};
const QUICK: { label: string; fy: number }[] = [
  { label: 'Top', fy: 20 },
  { label: 'Centre', fy: 50 },
  { label: 'Bottom', fy: 80 },
];
const STEP = 5;
const SAVE_DELAY_MS = 450;
const clamp = (n: number) => Math.min(100, Math.max(0, Math.round(n)));

type SaveResult = { ok: true } | { ok: false; error: string };
type Status = { state: 'idle' } | { state: 'saving' } | { state: 'saved' } | { state: 'error'; text: string };
type Pos = { fx: number; fy: number };

const SEG_ON = 'bg-surface text-ink shadow-sm ring-1 ring-line-strong/70';
const SEG = 'h-10 rounded-full px-4 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

/**
 * Live framing view of one slide, drawn exactly as the Home banner draws it: the same frame and crop at each size, the dots and the
 * Pause button where they really sit. Every size reads the same focal point: drag the pin (or tap the photo) on any size. "Safe
 * zones" outlines the dots and the button and draws thirds. Saves are debounced and one at a time.
 */
export function BannerPreview({
  slide,
  index,
  total,
  onSave,
}: {
  slide: BannerSlideItem;
  index: number;
  total: number;
  /** Saves the focal point (the parent applies it to its own list at once and undoes it when this fails). */
  onSave: (path: string, fx: number, fy: number) => Promise<SaveResult>;
}) {
  const [size, setSize] = useState<HeroBreakpoint>('phone');
  const [guides, setGuides] = useState(false);
  const [pos, setPos] = useState<Pos>({ fx: slide.fx, fy: slide.fy });
  const [status, setStatus] = useState<Status>({ state: 'idle' });

  const posRef = useRef(pos);
  const savedRef = useRef<Pos>({ fx: slide.fx, fy: slide.fy });
  const timer = useRef<number | null>(null);
  const flying = useRef(false);
  const again = useRef(false);
  const onSaveRef = useRef(onSave);
  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  const place = (fx: number, fy: number) => {
    posRef.current = { fx, fy };
    setPos({ fx, fy });
  };

  /** One save at a time; whatever moved meanwhile goes out right after. */
  async function flush() {
    if (flying.current) {
      again.current = true;
      return;
    }
    flying.current = true;
    do {
      again.current = false;
      const { fx, fy } = posRef.current;
      if (fx === savedRef.current.fx && fy === savedRef.current.fy) {
        setStatus({ state: 'idle' });
        break;
      }
      setStatus({ state: 'saving' });
      const res = await onSaveRef.current(slide.path, fx, fy).catch((): SaveResult => ({ ok: false, error: OFFLINE_ERROR }));
      if (res.ok) {
        savedRef.current = { fx, fy };
        if (!again.current) setStatus({ state: 'saved' });
      } else {
        again.current = false;
        place(savedRef.current.fx, savedRef.current.fy);
        setStatus({ state: 'error', text: res.error });
      }
    } while (again.current);
    flying.current = false;
  }

  /** Waits for a pause, so a run of taps or arrow presses is one request. */
  function schedule() {
    setStatus({ state: 'saving' });
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
  }

  const pinHint = 'Drag the pin, or tap the photo, to choose what stays in view.';

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="radiogroup" aria-label="Preview size" className={cn('inline-flex', TRAY)}>
          {(['phone', 'tablet', 'desktop'] as const).map((bp) => (
            <button key={bp} type="button" role="radio" aria-checked={size === bp} onClick={() => setSize(bp)} className={cn(SEG, size === bp ? SEG_ON : 'text-ink-2 hover:text-ink')}>
              {SCREENS[bp].label}
            </button>
          ))}
        </div>
        <button type="button" aria-pressed={guides} onClick={() => setGuides((v) => !v)} className={cn(SEG, 'inline-flex items-center gap-1.5 border', guides ? FILTER_ON : 'border-line bg-surface text-ink-2 hover:text-ink')}>
          <Grid3x3 aria-hidden className="size-4" /> Safe zones
        </button>
      </div>

      <Framer key={size} slide={slide} index={index} total={total} bp={size} pos={pos} guides={guides} onPlace={place} onRelease={schedule} />

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 text-[13px] text-ink-2">{pinHint}</p>
        <div className="flex flex-wrap items-center gap-2">
          <p role="status" className={cn('inline-flex items-center justify-end empty:hidden gap-1.5 text-xs font-semibold', status.state === 'error' ? 'text-danger' : status.state === 'saved' ? 'text-ok' : 'text-muted')}>
            {status.state === 'saving' ? (
              <>
                <Loader2 className="size-3.5 animate-spin" aria-hidden /> Saving…
              </>
            ) : status.state === 'saved' ? (
              <>
                <Check className="size-3.5" aria-hidden /> Saved
              </>
            ) : status.state === 'error' ? (
              status.text
            ) : null}
          </p>
          <span id="photo-position" className="text-[13px] font-semibold text-ink-2">
            Photo position
          </span>
          <div role="group" aria-labelledby="photo-position" className="inline-flex items-center gap-1.5">
            {QUICK.map((q) => {
              const active = Math.abs(pos.fx - 50) <= 2 && Math.abs(pos.fy - q.fy) <= 2;
              return (
                <button
                  key={q.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    place(50, q.fy);
                    schedule();
                  }}
                  className={cn(
                    SEG,
                    'hit-44 border',
                    active ? cn(FILTER_ON, 'shadow-sm') : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink',
                  )}
                >
                  {q.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

const GUIDE = 'outline-2 outline-dashed outline-offset-2 outline-primary';

function Framer({
  slide,
  index,
  total,
  bp,
  pos,
  guides,
  onPlace,
  onRelease,
}: {
  slide: BannerSlideItem;
  index: number;
  total: number;
  bp: HeroBreakpoint;
  pos: Pos;
  guides: boolean;
  onPlace: (fx: number, fy: number) => void;
  onRelease: () => void;
}) {
  const screen = SCREENS[bp];
  const height = heroStageHeight(bp, screen.width, screen.viewportH);
  const u = (px: number) => `calc(var(--u) * ${px})`;
  const stageRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [awake, setAwake] = useState(true);
  useEffect(() => {
    setAwake(true);
    const t = window.setTimeout(() => setAwake(false), 2500);
    return () => window.clearTimeout(t);
  }, [pos]);

  // Live full-bleed framing: matches HomeHero across phone, tablet and desktop with zero blurred side-fill.
  function pointTo(e: React.PointerEvent<HTMLDivElement>) {
    const r = stageRef.current?.getBoundingClientRect();
    if (!r?.width || !r.height) return;
    onPlace(clamp(((e.clientX - r.left) / r.width) * 100), clamp(((e.clientY - r.top) / r.height) * 100));
  }

  const url = slide.kind === 'video' ? slide.posterUrl : slide.url;
  const media = 'pointer-events-none relative size-full object-cover';
  const position = { objectPosition: focalPosition(pos) };

  const pinProps = {
    role: 'slider' as const,
    tabIndex: 0,
    'aria-label': `Visible area on ${screen.label.toLowerCase()}`,
    'aria-orientation': 'vertical' as const,
    'aria-valuemin': 0,
    'aria-valuemax': 100,
    'aria-valuenow': pos.fy,
    'aria-valuetext': `${pos.fx}% across, ${pos.fy}% down`,
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragging(true);
      pointTo(e);
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (dragging) pointTo(e);
    },
    onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragging) return;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      setDragging(false);
      pointTo(e);
      onRelease();
    },
    onPointerCancel: () => {
      if (!dragging) return;
      setDragging(false);
      onRelease();
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
      const move = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }[e.key];
      if (!move) return;
      e.preventDefault();
      onPlace(clamp(pos.fx + move[0]), clamp(pos.fy + move[1]));
      onRelease();
    },
  };

  return (
    <figure className={cn('flex min-w-0 flex-col gap-1.5', 'mx-auto w-full', bp === 'phone' && 'max-w-[343px]', bp === 'tablet' && 'max-w-[560px]')}>
      <figcaption className="sr-only">{screen.label}</figcaption>
      <div className="overflow-hidden rounded-panel border border-line bg-surface [container-type:inline-size]" style={{ '--u': `calc(100cqw / ${screen.width})` } as React.CSSProperties}>
        <div
          ref={stageRef}
          {...pinProps}
          style={{ aspectRatio: `${screen.width} / ${height}` }}
          onPointerEnter={() => setAwake(true)}
          onFocus={() => setAwake(true)}
          className="relative w-full cursor-crosshair touch-none overflow-hidden bg-tint select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
        >
          {url ? (
            <img src={url} alt="" width={slide.w} height={slide.h} draggable={false} className={media} style={position} />
          ) : (
            <video src={slide.url} muted playsInline preload="metadata" aria-hidden className={media} style={position} />
          )}

          {guides ? (
            <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full">
              <path d="M33.333 0V100M66.667 0V100M0 33.333H100M0 66.667H100" fill="none" stroke="#fff" strokeOpacity={0.7} strokeWidth={1} vectorEffect="non-scaling-stroke" />
            </svg>
          ) : null}

          {total > 1 ? (
            <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between" style={{ padding: u(bp === 'phone' ? 10 : 16) }}>
              <span className={cn('glass-scrim flex items-center rounded-full', guides && GUIDE)} style={{ height: u(24), padding: `0 ${u(6)}` }}>
                {Array.from({ length: Math.min(total, 6) }, (_, i) => (
                  <span key={i} className="flex justify-center" style={{ width: u(28) }}>
                    <span className={cn('block rounded-full bg-on-scrim', i !== index && 'opacity-65')} style={{ width: u(i === index ? 16 : 6), height: u(6) }} />
                  </span>
                ))}
              </span>
              <span className={cn('glass-scrim grid place-items-center rounded-full text-on-scrim', guides && GUIDE)} style={{ width: u(44), height: u(44) }}>
                <Pause style={{ width: u(16), height: u(16) }} />
              </span>
            </div>
          ) : null}

          <span
            aria-hidden
            className={cn(
              'pointer-events-none absolute z-10 grid size-11 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-surface bg-surface/45 text-ink shadow-float ring-1 ring-ink/40 backdrop-blur-md',
              'transition-[left,top,scale,opacity] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none',
              // At rest the pin fades, so the picture reads as people will see it.
              !dragging && !awake && 'opacity-35',
              dragging && 'scale-110 transition-[scale] duration-150',
            )}
            style={{ left: `${pos.fx}%`, top: `${pos.fy}%` }}
          >
            <Move className="icon-strong size-4" />
          </span>
        </div>
      </div>
    </figure>
  );
}
