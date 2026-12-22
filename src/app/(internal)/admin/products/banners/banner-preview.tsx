'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Grid3x3, Loader2, Move } from 'lucide-react';
import { focalPosition, heroStageHeight, type HeroBreakpoint } from '@/lib/catalogue-shared';
import { bannerShowsWhole, getPhotoFrameMode } from '@/lib/images/framing';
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
/** Height of the bar under the stage at full size: 44 px controls inside py-2 on tablet, py-4 on desktop. */
const BAR_PX = { tablet: 60, desktop: 76 } as const;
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

const SEG = 'h-11 rounded-full px-4 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

/**
 * Live framing view of one slide, drawn as the Home hero really draws it. From 768px the phone (or, with the toggle, the tablet) and
 * the desktop stand side by side; below that one size at a time. Every size reads the same focal point: drag the pin (or tap the
 * photo) on any size that crops it. A size that shows the slide whole says so on its frame and has no pin. Guides outline the
 * phone's dots and the tablet / desktop bar, and draw thirds. (There is no Explore button: the whole stage is the link.) Saves are debounced and one at a time.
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
  const [small, setSmall] = useState<'phone' | 'tablet'>('phone');
  const [single, setSingle] = useState<HeroBreakpoint>('phone');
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

  const listFmt = new Intl.ListFormat('en-GB', { style: 'long', type: 'conjunction' });
  const bps: HeroBreakpoint[] = ['phone', 'tablet', 'desktop'];
  const wholeLabels = bps
    .filter((bp) => bannerShowsWhole(slide, SCREENS[bp].width / heroStageHeight(bp, SCREENS[bp].width, SCREENS[bp].viewportH)))
    .map((bp) => SCREENS[bp].label.toLowerCase());
  const cropLabels = bps
    .filter((bp) => !bannerShowsWhole(slide, SCREENS[bp].width / heroStageHeight(bp, SCREENS[bp].width, SCREENS[bp].viewportH)))
    .map((bp) => SCREENS[bp].label.toLowerCase());
  const pinHint =
    cropLabels.length === 0
      ? 'Shown whole at every size so nothing is cut.'
      : wholeLabels.length === 0
        ? 'Drag the pin, or tap the photo, to choose what stays in view.'
        : `${listFmt.format(wholeLabels).replace(/^./, (c) => c.toUpperCase())} ${wholeLabels.length === 1 ? 'shows' : 'show'} this banner whole. Drag the pin to frame ${listFmt.format(cropLabels)}.`;
  const frame = (bp: HeroBreakpoint) => <Framer key={bp} slide={slide} name={name} index={index} total={total} bp={bp} pos={pos} guides={guides} onPlace={place} onRelease={schedule} />;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Phones: one size at a time. */}
        <div role="radiogroup" aria-label="Preview size" className="inline-flex rounded-full border border-line bg-surface p-0.5 md:hidden">
          {(['phone', 'tablet', 'desktop'] as const).map((bp) => (
            <button key={bp} type="button" role="radio" aria-checked={single === bp} onClick={() => setSingle(bp)} className={cn(SEG, single === bp ? 'bg-primary text-on-primary' : 'text-ink-2 hover:text-ink')}>
              {SCREENS[bp].label}
            </button>
          ))}
        </div>
        {/* From 768px: the desktop is always there; this picks what stands beside it. */}
        <div role="radiogroup" aria-label="Shown beside the desktop" className="hidden rounded-full border border-line bg-surface p-0.5 md:inline-flex">
          {(['phone', 'tablet'] as const).map((bp) => (
            <button key={bp} type="button" role="radio" aria-checked={small === bp} onClick={() => setSmall(bp)} className={cn(SEG, small === bp ? 'bg-primary text-on-primary' : 'text-ink-2 hover:text-ink')}>
              {SCREENS[bp].label}
            </button>
          ))}
        </div>
        <button type="button" aria-pressed={guides} onClick={() => setGuides((v) => !v)} className={cn(SEG, 'inline-flex items-center gap-1.5 border', guides ? 'border-primary bg-tint text-ink' : 'border-line bg-surface text-ink-2 hover:text-ink')}>
          <Grid3x3 aria-hidden className="size-4" /> Guides
        </button>
      </div>

      <div className="md:hidden">{frame(single)}</div>
      <div className={cn('hidden items-start gap-4 md:grid', small === 'phone' ? 'md:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]' : 'md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]')}>
        {frame(small)}
        {frame('desktop')}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 text-[13px] text-ink-2">{pinHint}</p>
        <div className="flex items-center gap-2">
          <p role="status" className={cn('inline-flex min-w-16 items-center justify-end gap-1.5 text-xs font-semibold', status.state === 'error' ? 'text-danger' : status.state === 'saved' ? 'text-ok' : 'text-muted')}>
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
                  onClick={() => {
                    place(50, q.fy);
                    schedule();
                  }}
                  className={cn(SEG, active ? 'bg-primary text-on-primary' : 'text-ink-2 hover:bg-tint hover:text-ink')}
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
  name,
  index,
  total,
  bp,
  pos,
  guides,
  onPlace,
  onRelease,
}: {
  slide: BannerSlideItem;
  name: string;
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
  const showBar = bp !== 'phone';
  const desktop = bp === 'desktop';
  const barPx = desktop ? BAR_PX.desktop : BAR_PX.tablet;
  const u = (px: number) => `calc(var(--u) * ${px})`;
  const stageRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  // Same shared 75% visibility rule as HomeHero across phone, tablet, and desktop.
  const whole = bannerShowsWhole(slide, screen.width / height);
  const exposeAxis = whole ? getPhotoFrameMode(slide.w, slide.h, screen.width / height, 1).exposeAxis : null;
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

  function pointTo(e: React.PointerEvent<HTMLDivElement>) {
    const r = stageRef.current?.getBoundingClientRect();
    if (!r?.width || !r.height) return;
    onPlace(clamp(((e.clientX - r.left) / r.width) * 100), clamp(((e.clientY - r.top) / r.height) * 100));
  }

  const url = slide.kind === 'video' ? slide.posterUrl : slide.url;
  const media = cn('pointer-events-none relative size-full', whole ? 'object-contain object-center' : 'object-cover');
  const position = whole ? joinMask : { objectPosition: focalPosition(pos) };

  const pinProps = whole
    ? { 'aria-hidden': true as const }
    : {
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
    <figure className={cn('flex min-w-0 flex-col gap-1.5', bp === 'phone' && 'mx-auto w-full max-w-[300px]')}>
      <figcaption className="flex items-center justify-between gap-2 px-0.5">
        <span className="text-[13px] font-semibold text-ink">{screen.label}</span>
        {whole ? <span className="rounded-full bg-tint px-2.5 py-0.5 text-xs font-medium text-ink-2">Shown whole</span> : null}
      </figcaption>
      <div className="overflow-hidden rounded-panel border border-line bg-surface [container-type:inline-size]" style={{ '--u': `calc(100cqw / ${screen.width})` } as React.CSSProperties}>
        <div
          ref={stageRef}
          {...pinProps}
          style={{ aspectRatio: `${screen.width} / ${height}` }}
          className={cn('relative w-full overflow-hidden bg-tint select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary', !whole && 'cursor-crosshair touch-none')}
        >
          {whole && url ? <img src={url} alt="" aria-hidden draggable={false} className="pointer-events-none absolute inset-0 size-full scale-[1.18] object-cover opacity-60 blur-2xl saturate-[1.08] select-none" /> : null}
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

          {!showBar ? (
            <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-center p-[calc(var(--u)*12)]">
              <span className={cn('glass-scrim flex items-center gap-[calc(var(--u)*4)] rounded-full px-[calc(var(--u)*10)]', guides && GUIDE)} style={{ height: 'calc(var(--u) * 44)' }}>
                {Array.from({ length: Math.min(total, 6) }, (_, i) => (
                  <span key={i} className={cn('block rounded-full bg-on-scrim', i === index ? 'w-[calc(var(--u)*16)]' : 'w-[calc(var(--u)*6)] opacity-75')} style={{ height: 'calc(var(--u) * 6)' }} />
                ))}
              </span>
            </div>
          ) : null}

          {whole ? null : (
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
          )}
        </div>

        {showBar ? (
          <div
            aria-hidden
            className={cn('flex items-center justify-between border-t border-line bg-surface', guides && 'outline-2 outline-dashed -outline-offset-4 outline-primary')}
            style={{ height: u(barPx), paddingLeft: u(desktop ? 28 : 24), paddingRight: u(desktop ? 28 : 12) }}
          >
            <span translate="no" className="truncate font-display font-semibold text-ink" style={{ fontSize: u(22) }}>
              {desktop && name === 'INDFURN' ? 'INDFURN Collection' : name}
            </span>
            {desktop && total > 1 ? (
              <span className="flex shrink-0 items-center text-ink-2" style={{ gap: u(8) }}>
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
          </div>
        ) : null}
      </div>
    </figure>
  );
}
