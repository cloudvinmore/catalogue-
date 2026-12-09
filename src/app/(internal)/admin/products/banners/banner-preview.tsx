'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, ChevronLeft, ChevronRight, Loader2, Move } from 'lucide-react';
import { BRAND_VIEW_STAGE, focalPosition, heroStageHeight, type BrandView, type HeroBreakpoint } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';
import type { BannerSlideItem } from './banner-manager';

/**
 * A typical screen per size: the hero's width there and the viewport height its `vh` limits read from.
 * Tablet is a portrait iPad; desktop a 1440 x 900 window, where the hero is the whole screen under the top bar.
 */
const SCREENS: { bp: HeroBreakpoint; label: string; width: number; viewportH: number; wrap: string }[] = [
  { bp: 'tablet', label: 'Tablet', width: 704, viewportH: 1024, wrap: 'w-full' },
  { bp: 'desktop', label: 'Desktop', width: 1440, viewportH: 900, wrap: 'w-full' },
  { bp: 'phone', label: 'Phone', width: 343, viewportH: 812, wrap: 'w-full max-w-[300px]' },
];
/** The slim bar under the stage on tablet is 60 px tall at full size (py-2 around 44 px controls). Desktop has none. */
const BAR_PX = 60;
const QUICK: { label: string; fy: number }[] = [
  { label: 'Top', fy: 20 },
  { label: 'Center', fy: 50 },
  { label: 'Bottom', fy: 80 },
];
const STEP = 5;
const SAVE_DELAY_MS = 450;
const clamp = (n: number) => Math.min(100, Math.max(0, Math.round(n)));

type SaveResult = { ok: true } | { ok: false; error: string };
type Status = { state: 'idle' } | { state: 'saving' } | { state: 'saved' } | { state: 'error'; text: string };

/**
 * Live framing editor. The preview is the Home hero at tablet, desktop or phone size, with the same fixed stage (the desktop one is
 * the full screen under the top bar, with its scrim, headline and controls drawn where the page puts them); the pin is the part
 * of the photo that stays in view when the stage crops it. Drag the pin or tap the photo to move it.
 */
export function BannerPreview({
  slide,
  view,
  name,
  index,
  total,
  onSave,
}: {
  slide: BannerSlideItem;
  view: BrandView;
  name: string;
  index: number;
  total: number;
  /** Saves the focal point (the parent applies it to its own list at once and undoes it when this fails). */
  onSave: (path: string, fx: number, fy: number) => Promise<SaveResult>;
}) {
  const [bp, setBp] = useState<HeroBreakpoint>('tablet');

  return (
    <div className="flex flex-col gap-3">
      <div role="radiogroup" aria-label="Preview size" className="inline-flex self-start rounded-full border border-line bg-surface p-0.5">
        {SCREENS.map((s) => (
          <button
            key={s.bp}
            type="button"
            role="radio"
            aria-checked={bp === s.bp}
            onClick={() => setBp(s.bp)}
            className={cn(
              'h-11 rounded-full px-4 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
              bp === s.bp ? 'bg-primary text-on-primary' : 'text-ink-2 hover:text-ink',
            )}
          >
            {s.label}
          </button>
        ))}
      </div>
      <Framer key={slide.path} slide={slide} view={view} name={name} index={index} total={total} bp={bp} onSave={onSave} />
    </div>
  );
}

function Framer({
  slide,
  view,
  name,
  index,
  total,
  bp,
  onSave,
}: {
  slide: BannerSlideItem;
  view: BrandView;
  name: string;
  index: number;
  total: number;
  bp: HeroBreakpoint;
  onSave: (path: string, fx: number, fy: number) => Promise<SaveResult>;
}) {
  const screen = SCREENS.find((s) => s.bp === bp)!;
  const height = heroStageHeight(bp, screen.width, screen.viewportH);
  const showBar = bp === 'tablet';
  const stageCopy = BRAND_VIEW_STAGE[view];
  const isVideo = slide.kind === 'video';

  const [pos, setPos] = useState({ fx: slide.fx, fy: slide.fy });
  const [dragging, setDragging] = useState(false);
  const [status, setStatus] = useState<Status>({ state: 'idle' });

  const stageRef = useRef<HTMLDivElement>(null);
  const posRef = useRef(pos);
  const savedRef = useRef({ fx: slide.fx, fy: slide.fy });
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
      const res = await onSaveRef.current(slide.path, fx, fy).catch((): SaveResult => ({ ok: false, error: 'No connection. Try again.' }));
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

  function pointTo(e: React.PointerEvent<HTMLDivElement>) {
    const el = stageRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    place(clamp(((e.clientX - r.left) / r.width) * 100), clamp(((e.clientY - r.top) / r.height) * 100));
  }

  function setQuick(fy: number) {
    place(50, fy);
    schedule();
  }

  const url = slide.kind === 'video' ? slide.posterUrl : slide.url;

  return (
    <>
      <div
        className={cn('overflow-hidden rounded-panel border border-line bg-surface [container-type:inline-size]', screen.wrap)}
        style={{ '--u': `calc(100cqw / ${screen.width})` } as React.CSSProperties}
      >
        <div
          ref={stageRef}
          role="slider"
          tabIndex={0}
          aria-label="Visible area"
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pos.fy}
          aria-valuetext={`${pos.fx}% across, ${pos.fy}% down`}
          onPointerDown={(e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
            pointTo(e);
          }}
          onPointerMove={(e) => {
            if (dragging) pointTo(e);
          }}
          onPointerUp={(e) => {
            if (!dragging) return;
            if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
            setDragging(false);
            pointTo(e);
            schedule();
          }}
          onPointerCancel={() => {
            if (!dragging) return;
            setDragging(false);
            schedule();
          }}
          onKeyDown={(e) => {
            const move = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }[e.key];
            if (!move) return;
            e.preventDefault();
            place(clamp(posRef.current.fx + move[0]), clamp(posRef.current.fy + move[1]));
            schedule();
          }}
          style={{ aspectRatio: `${screen.width} / ${height}` }}
          className="relative w-full touch-none overflow-hidden bg-tint select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
        >
          {url ? (
            <img src={url} alt="" width={slide.w} height={slide.h} draggable={false} className="pointer-events-none size-full object-cover" style={{ objectPosition: focalPosition(pos) }} />
          ) : (
            <video src={slide.url} muted playsInline preload="metadata" aria-hidden className="pointer-events-none size-full object-cover" style={{ objectPosition: focalPosition(pos) }} />
          )}

          {!showBar ? (
            <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between p-[calc(var(--u)*12)]">
              <span className="glass-scrim flex items-center gap-[calc(var(--u)*4)] rounded-full px-[calc(var(--u)*10)]" style={{ height: 'calc(var(--u) * 44)' }}>
                {Array.from({ length: Math.min(total, 6) }, (_, i) => (
                  <span key={i} className={cn('block rounded-full bg-on-scrim', i === index ? 'w-[calc(var(--u)*16)]' : 'w-[calc(var(--u)*6)] opacity-75')} style={{ height: 'calc(var(--u) * 6)' }} />
                ))}
              </span>
              <span className="glass-scrim flex items-center rounded-full px-[calc(var(--u)*20)] font-semibold text-on-scrim" style={{ height: 'calc(var(--u) * 44)', fontSize: 'calc(var(--u) * 13)' }}>
                Explore
              </span>
            </div>
          ) : null}

          {bp === 'desktop' ? (
            <div aria-hidden className="pointer-events-none absolute inset-0 text-on-scrim">
              {/* The same two feathered scrims as the page (see globals.css), so the crop is judged with the copy on it */}
              <div className={cn('absolute inset-0', isVideo ? 'hero-scrim-video' : 'hero-scrim')} />
              {/* Copy in the lower-left third, 128 px above the floor; the page's gutter is 48 px */}
              <div className="absolute inset-x-0 bottom-0" style={{ paddingLeft: 'calc(var(--u) * 48)', paddingBottom: 'calc(var(--u) * 128)' }}>
                <div className="flex flex-col items-start" style={{ gap: 'calc(var(--u) * 20)', maxWidth: 'calc(var(--u) * 560)' }}>
                  <p className="flex items-center font-medium uppercase" style={{ gap: 'calc(var(--u) * 12)', fontSize: 'calc(var(--u) * 11)', letterSpacing: '0.28em' }}>
                    <span className="bg-on-scrim/80" style={{ width: 'calc(var(--u) * 24)', height: 1 }} />
                    {stageCopy.brand}
                    <span className="rounded-full bg-gold" style={{ width: 'calc(var(--u) * 4)', height: 'calc(var(--u) * 4)' }} />
                    {stageCopy.kind}
                  </p>
                  {isVideo ? null : (
                    <p className="font-display font-medium text-balance" style={{ fontSize: 'calc(var(--u) * 75)', lineHeight: 0.94, letterSpacing: '-0.02em' }}>
                      {stageCopy.headline}
                    </p>
                  )}
                  <span className="flex items-center rounded-full bg-on-scrim font-semibold text-scrim shadow-float" style={{ height: 'calc(var(--u) * 48)', padding: '0 calc(var(--u) * 28)', fontSize: 'calc(var(--u) * 14)', gap: 'calc(var(--u) * 8)', marginTop: 'calc(var(--u) * 4)' }}>
                    Explore collection <ArrowRight style={{ width: 'calc(var(--u) * 16)', height: 'calc(var(--u) * 16)' }} />
                  </span>
                </div>
              </div>
              {total > 1 ? (
                <div className="absolute rounded-full shadow-float" style={{ right: 'calc(var(--u) * 48)', bottom: 'calc(var(--u) * 128)' }}>
                  <div className="glass-scrim flex flex-col rounded-full backdrop-blur-xl" style={{ padding: 'calc(var(--u) * 2)', paddingBottom: 'calc(var(--u) * 8)' }}>
                    <div className="flex items-center">
                      <span className="grid place-items-center" style={{ width: 'calc(var(--u) * 44)', height: 'calc(var(--u) * 44)' }}>
                        <ChevronLeft style={{ width: 'calc(var(--u) * 20)', height: 'calc(var(--u) * 20)' }} />
                      </span>
                      <span className="bg-on-scrim/25" style={{ width: 1, height: 'calc(var(--u) * 20)' }} />
                      <span className="text-center font-semibold tabular-nums" style={{ fontSize: 'calc(var(--u) * 12)', minWidth: 'calc(var(--u) * 68)' }}>
                        {String(index + 1).padStart(2, '0')} / {String(total).padStart(2, '0')}
                      </span>
                      <span className="bg-on-scrim/25" style={{ width: 1, height: 'calc(var(--u) * 20)' }} />
                      <span className="grid place-items-center" style={{ width: 'calc(var(--u) * 44)', height: 'calc(var(--u) * 44)' }}>
                        <ChevronRight style={{ width: 'calc(var(--u) * 20)', height: 'calc(var(--u) * 20)' }} />
                      </span>
                    </div>
                    <span className="block overflow-hidden rounded-full bg-on-scrim/30" style={{ height: 'calc(var(--u) * 2)', margin: 'calc(var(--u) * 2) calc(var(--u) * 16) 0' }}>
                      <span className="block h-full w-2/5 bg-on-scrim" />
                    </span>
                  </div>
                </div>
              ) : null}
              {/* The dock floats over the lowest 92 px of the real screen: this band shows where nothing sits */}
              <div className="absolute inset-x-0 bottom-0 border-t border-dashed border-on-scrim/40" style={{ height: 'calc(var(--u) * 92)' }} />
            </div>
          ) : null}

          <span
            aria-hidden
            className={cn(
              'pointer-events-none absolute z-10 grid size-11 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-surface bg-surface/45 text-ink shadow-float ring-1 ring-ink/40 backdrop-blur-md',
              'transition-[left,top,scale] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none',
              dragging && 'scale-110 transition-[scale] duration-150',
            )}
            style={{ left: `${pos.fx}%`, top: `${pos.fy}%` }}
          >
            <Move className="size-4" strokeWidth={2} />
          </span>
        </div>

        {showBar ? (
          <div
            aria-hidden
            className="flex items-center justify-between border-t border-line bg-surface"
            style={{ height: `calc(var(--u) * ${BAR_PX})`, paddingLeft: 'calc(var(--u) * 24)', paddingRight: 'calc(var(--u) * 12)' }}
          >
            <span translate="no" className="truncate font-display font-semibold text-ink" style={{ fontSize: 'calc(var(--u) * 22)' }}>
              {name}
            </span>
            <span className="flex shrink-0 items-center text-muted" style={{ gap: 'calc(var(--u) * 4)' }}>
              <span className="flex items-center rounded-full bg-primary font-semibold text-on-primary" style={{ height: 'calc(var(--u) * 44)', fontSize: 'calc(var(--u) * 13)', padding: '0 calc(var(--u) * 20)' }}>
                Explore collection
              </span>
            </span>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink">Adjust visible area</p>
          <p className="text-xs text-muted">Drag the pin or tap the photo to shift up or down.</p>
        </div>
        <div className="flex items-center gap-2">
          <p role="status" className={cn('inline-flex min-w-20 items-center justify-end gap-1.5 text-xs font-semibold', status.state === 'error' ? 'text-danger' : status.state === 'saved' ? 'text-ok' : 'text-muted')}>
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
          <div role="group" aria-label="Quick position" className="inline-flex rounded-full border border-line bg-surface p-0.5">
            {QUICK.map((q) => {
              const active = pos.fx === 50 && pos.fy === q.fy;
              return (
                <button
                  key={q.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setQuick(q.fy)}
                  className={cn(
                    'h-11 rounded-full px-4 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                    active ? 'bg-primary text-on-primary' : 'text-ink-2 hover:bg-tint hover:text-ink',
                  )}
                >
                  {q.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
}
