'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Loader2, Move } from 'lucide-react';
import { focalPosition, heroShowsWhole, heroStageHeight, type HeroBreakpoint } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';
import type { BannerSlideItem } from './banner-manager';

/**
 * A typical screen per size: the hero's width there and the viewport height its `vh` limits read from.
 * Tablet is a portrait iPad; desktop a 1440 x 900 window, where the hero spans the 1344 px page canvas.
 */
const SCREENS: { bp: HeroBreakpoint; label: string; width: number; viewportH: number; wrap: string }[] = [
  { bp: 'tablet', label: 'Tablet', width: 704, viewportH: 1024, wrap: 'w-full' },
  { bp: 'desktop', label: 'Desktop', width: 1344, viewportH: 900, wrap: 'w-full' },
  { bp: 'phone', label: 'Phone', width: 343, viewportH: 812, wrap: 'w-full max-w-[300px]' },
];
/** Height of the bar under the stage at full size: 44 px controls inside py-2 on tablet, py-4 on desktop. */
const BAR_PX = { tablet: 60, desktop: 76 } as const;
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
 * Live framing editor. The preview is the Home hero at tablet, desktop or phone size, with the same fixed stage and the bar under
 * it; the pin is the part of the photo that stays in view when the stage crops it. Drag the pin or tap the photo to move it.
 */
export function BannerPreview({
  slide,
  name,
  index,
  total,
  onSave,
}: {
  slide: BannerSlideItem;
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
      <Framer key={slide.path} slide={slide} name={name} index={index} total={total} bp={bp} onSave={onSave} />
    </div>
  );
}

function Framer({
  slide,
  name,
  index,
  total,
  bp,
  onSave,
}: {
  slide: BannerSlideItem;
  name: string;
  index: number;
  total: number;
  bp: HeroBreakpoint;
  onSave: (path: string, fx: number, fy: number) => Promise<SaveResult>;
}) {
  const screen = SCREENS.find((s) => s.bp === bp)!;
  const height = heroStageHeight(bp, screen.width, screen.viewportH);
  const showBar = bp !== 'phone';
  const desktop = bp === 'desktop';
  const barPx = desktop ? BAR_PX.desktop : BAR_PX.tablet;
  const u = (px: number) => `calc(var(--u) * ${px})`;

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
  // As on Home: below 1280px a wide banner is shown whole, so there the point only shows on the desktop preview.
  const whole = !desktop && heroShowsWhole(slide);
  const media = cn('pointer-events-none relative size-full', whole ? cn('object-contain', bp === 'phone' && 'object-top') : 'object-cover');
  const position = whole ? undefined : { objectPosition: focalPosition(pos) };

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
          {whole && url ? <img src={url} alt="" aria-hidden draggable={false} className="pointer-events-none absolute inset-0 size-full scale-110 object-cover opacity-60 blur-2xl" /> : null}
          {url ? (
            <img src={url} alt="" width={slide.w} height={slide.h} draggable={false} className={media} style={position} />
          ) : (
            <video src={slide.url} muted playsInline preload="metadata" aria-hidden className={media} style={position} />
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
            style={{ height: u(barPx), paddingLeft: u(desktop ? 28 : 24), paddingRight: u(desktop ? 28 : 12) }}
          >
            <span translate="no" className="truncate font-display font-semibold text-ink" style={{ fontSize: u(22) }}>
              {desktop && name === 'INDFURN' ? 'INDFURN Collection' : name}
            </span>
            <span className="flex shrink-0 items-center" style={{ gap: u(20) }}>
              {desktop && total > 1 ? (
                <span className="flex items-center text-ink-2" style={{ gap: u(8) }}>
                  <span className="grid place-items-center rounded-full border border-line" style={{ width: u(36), height: u(36) }}>
                    <ChevronLeft style={{ width: u(16), height: u(16) }} />
                  </span>
                  <span className="text-center font-semibold tabular-nums" style={{ fontSize: u(12), minWidth: u(68) }}>
                    {String(index + 1).padStart(2, '0')} / {String(total).padStart(2, '0')}
                  </span>
                  <span className="grid place-items-center rounded-full border border-line" style={{ width: u(36), height: u(36) }}>
                    <ChevronRight style={{ width: u(16), height: u(16) }} />
                  </span>
                </span>
              ) : null}
              <span className="flex items-center rounded-full bg-primary font-semibold text-on-primary" style={{ height: u(44), fontSize: u(13), padding: `0 ${u(20)}` }}>
                Explore collection
              </span>
            </span>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink">Adjust visible area</p>
          <p className="text-xs text-muted">{whole ? 'Shown whole at this size. The point sets the desktop crop.' : 'Drag the pin or tap the photo to shift up or down.'}</p>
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
