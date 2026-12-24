'use client';

import { useCallback, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, Crosshair, Loader2, Minus, Plus, RotateCw } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { warmUploadTools } from '@/lib/images/warm-upload';
import {
  PORTRAIT_H,
  PORTRAIT_W,
  ZOOM_MAX,
  ZOOM_MIN,
  framingOf,
  panView,
  renderPortraitCrop,
  rotateView,
  scaleOf,
  startView,
  turnedSize,
  viewFrom,
  zoomView,
  type CropView,
  type Dims,
  type PortraitFraming,
} from '@/lib/images/portrait-crop';

/*
 * Crop and position a staff ID photo before it is stored. The frame is the printed card's 4:5 portrait box; a dashed ring shows
 * the part the round profile picture keeps (a round `object-cover` avatar shows the middle square of a 4:5 photo).
 * Drag (mouse or finger), pinch or wheel to zoom, a nudge pad, a zoom slider, a quarter-turn and the arrow keys. The picture
 * always covers the frame (see lib/images/portrait-crop.ts), and what is on screen is what is exported: 600 x 750.
 * The preview moves with `transform` only. No dependency: Pointer Events and one canvas.
 */

/** One tap of the nudge pad, in frame pixels (600 wide): about 1.3% of the frame. */
const NUDGE = 8;
const ZOOM_STEP = 0.1;

export type PortraitCropperProps = {
  /** The picture to crop. null = closed. */
  file: File | null;
  /** Where to start (an earlier crop of the same file). */
  initial?: PortraitFraming;
  /** The 600 x 750 JPEG, and the framing that made it (hand it back as `initial` to adjust the same crop again). */
  onConfirm: (cropped: File, framing: PortraitFraming) => void;
  onCancel: () => void;
};

/** What the footer needs from the body, which owns the loading and the export. */
type CropState = { ready: boolean; busy: boolean; errored: boolean };
const IDLE: CropState = { ready: false, busy: false, errored: false };
type CropperHandle = { confirm: () => void };

export function PortraitCropper({ file, initial, onConfirm, onCancel }: PortraitCropperProps) {
  // The dialog keeps its content for the 160 ms it takes to leave, so keep showing the last file until it is gone.
  const [shown, setShown] = useState(file);
  if (file && file !== shown) setShown(file);
  const [state, setState] = useState<CropState>(IDLE);
  const body = useRef<CropperHandle>(null);
  const report = useCallback((next: CropState) => setState((prev) => (prev.ready === next.ready && prev.busy === next.busy && prev.errored === next.errored ? prev : next)), []);
  return (
    <FloatingDialog
      open={!!file}
      onClose={onCancel}
      title="Adjust photo"
      size="studio"
      focusSelector={null}
      closeOnBackdrop={false}
      busy={state.busy}
      footer={
        <DialogActions>
          <Button variant="outline" disabled={state.busy} onClick={onCancel}>
            Cancel
          </Button>
          {state.errored ? null : (
            <Button disabled={!state.ready || state.busy} onClick={() => body.current?.confirm()}>
              {state.busy ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />} {state.busy ? 'Cropping…' : 'Use this photo'}
            </Button>
          )}
        </DialogActions>
      }
    >
      {shown ? <CropperBody ref={body} key={`${shown.name}:${shown.size}:${shown.lastModified}`} file={shown} initial={initial} onConfirm={onConfirm} onState={report} /> : null}
    </FloatingDialog>
  );
}

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; url: string; dims: Dims };
type Point = { x: number; y: number };

function CropperBody({ ref, file, initial, onConfirm, onState }: { ref: React.Ref<CropperHandle>; file: File; initial?: PortraitFraming; onConfirm: PortraitCropperProps['onConfirm']; onState: (s: CropState) => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const picture = useRef<{ img: HTMLImageElement; dims: Dims } | null>(null);
  const viewRef = useRef<CropView | null>(null); // the latest view, for handlers that fire faster than React renders
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<{ view: CropView; pts: Point[] } | null>(null);
  const [start] = useState(initial); // only where it opens: the dialog keeps this mounted while it leaves
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [view, setView] = useState<CropView | null>(null);
  const [stageWidth, setStageWidth] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const hintId = useId();

  // Load the file the way the camera meant it: an <img> applies the EXIF turn, and so does drawing it to a canvas.
  useEffect(() => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    let alive = true;
    img.onload = () => {
      if (!alive) return;
      const dims = { w: img.naturalWidth, h: img.naturalHeight };
      if (!dims.w || !dims.h) return setLoad({ status: 'error' });
      picture.current = { img, dims };
      const first = viewFrom(start, dims);
      viewRef.current = first;
      setView(first);
      setLoad({ status: 'ready', url, dims });
    };
    img.onerror = () => {
      if (alive) setLoad({ status: 'error' });
    };
    img.src = url;
    return () => {
      alive = false;
      img.onload = img.onerror = null;
      URL.revokeObjectURL(url);
    };
  }, [file, start]);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => setStageWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [load.status]);

  // Keyboard users land on the framing area, not on Close. A beat later: the dialog has opened by then.
  useEffect(() => {
    if (load.status !== 'ready') return;
    const id = setTimeout(() => stage.current?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(id);
  }, [load.status]);

  const commit = useCallback((next: CropView) => {
    viewRef.current = next;
    setView(next);
  }, []);
  const update = useCallback(
    (fn: (v: CropView, dims: Dims) => CropView) => {
      const v = viewRef.current;
      const p = picture.current;
      if (v && p) commit(fn(v, p.dims));
    },
    [commit],
  );

  // The wheel needs a non-passive listener to stop the dialog's body scrolling underneath.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const v = viewRef.current;
      const p = picture.current;
      if (!v || !p) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const gain = e.ctrlKey ? 0.01 : 0.0018; // a trackpad pinch arrives as ctrl + wheel with small steps
      const r = el.getBoundingClientRect();
      commit(zoomView(v, p.dims, v.zoom * Math.exp(-e.deltaY * unit * gain), ((e.clientX - r.left) * PORTRAIT_W) / r.width, ((e.clientY - r.top) * PORTRAIT_H) / r.height));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [commit, load.status]);

  const framePoint = (e: React.PointerEvent): Point => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * PORTRAIT_W) / r.width, y: ((e.clientY - r.top) * PORTRAIT_H) / r.height };
  };
  // Every time the set of fingers changes, the gesture starts again from the view as it is now: no jump when one lifts.
  const rebase = () => {
    gesture.current = viewRef.current ? { view: viewRef.current, pts: [...pointers.current.values()] } : null;
  };

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if ((e.pointerType === 'mouse' && e.button !== 0) || !viewRef.current || pointers.current.size >= 2) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId); // keeps the drag going when the finger or mouse leaves the frame
    } catch {
      // The pointer is already gone (a very quick tap); the gesture below still works while it stays over the frame.
    }
    pointers.current.set(e.pointerId, framePoint(e));
    rebase();
  }
  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const p = picture.current;
    const g = gesture.current;
    if (!pointers.current.has(e.pointerId) || !g || !p) return;
    pointers.current.set(e.pointerId, framePoint(e));
    const now = [...pointers.current.values()];
    if (now.length === 1) {
      commit(panView(g.view, p.dims, now[0].x - g.pts[0].x, now[0].y - g.pts[0].y));
    } else if (now.length === 2 && g.pts.length === 2) {
      const before = Math.hypot(g.pts[0].x - g.pts[1].x, g.pts[0].y - g.pts[1].y) || 1;
      const after = Math.hypot(now[0].x - now[1].x, now[0].y - now[1].y);
      const from = { x: (g.pts[0].x + g.pts[1].x) / 2, y: (g.pts[0].y + g.pts[1].y) / 2 };
      const to = { x: (now[0].x + now[1].x) / 2, y: (now[0].y + now[1].y) / 2 };
      // Zoom about the fingers' first midpoint, then follow the midpoint as it travels.
      commit(panView(zoomView(g.view, p.dims, g.view.zoom * (after / before), from.x, from.y), p.dims, to.x - from.x, to.y - from.y));
    }
  }
  function onPointerEnd(e: React.PointerEvent<HTMLDivElement>) {
    if (pointers.current.delete(e.pointerId)) rebase();
  }

  const nudge = (dx: number, dy: number) => update((v, d) => panView(v, d, dx, dy));
  const zoomBy = (delta: number) => update((v, d) => zoomView(v, d, Math.round((v.zoom + delta) * 100) / 100));
  const reset = () => update((v, d) => startView(d, v.rotation));
  const turn = () => update(rotateView);

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const step = NUDGE * (e.shiftKey ? 5 : 1);
    const actions: Record<string, () => void> = {
      ArrowLeft: () => nudge(-step, 0),
      ArrowRight: () => nudge(step, 0),
      ArrowUp: () => nudge(0, -step),
      ArrowDown: () => nudge(0, step),
      '+': () => zoomBy(ZOOM_STEP),
      '=': () => zoomBy(ZOOM_STEP),
      '-': () => zoomBy(-ZOOM_STEP),
      _: () => zoomBy(-ZOOM_STEP),
      '0': reset,
      r: turn,
      R: turn,
    };
    const action = actions[e.key];
    if (!action) return;
    e.preventDefault();
    action();
  }

  async function confirm() {
    const p = picture.current;
    const v = viewRef.current;
    if (!p || !v || busy) return;
    setBusy(true);
    setFailed(null);
    try {
      onConfirm(await renderPortraitCrop(p.img, p.dims, v, file.name), framingOf(v, p.dims));
    } catch {
      setFailed('Unable to crop the photo. Please try another picture.');
      setBusy(false);
    }
  }

  const ready = load.status === 'ready' && view;
  const dims = load.status === 'ready' ? load.dims : null;

  // The footer (Cancel, Use this photo) lives in the dialog, outside this body: hand it the state it needs and the confirm action.
  useImperativeHandle(ref, () => ({ confirm: () => void confirm() }));
  const isReady = !!ready;
  const errored = load.status === 'error';
  useEffect(() => {
    onState({ ready: isReady, busy, errored });
  }, [onState, isReady, busy, errored]);
  useEffect(() => () => onState(IDLE), [onState]);
  // Fewer than 300 picture pixels across the frame (more than 2 frame pixels per picture pixel): enlarged past its own detail.
  const soft = ready && dims ? scaleOf(view, dims) > 2 : false;

  // The picture is laid out at its own size and only transformed: centre it on the frame point it belongs at, turn, scale.
  let imageStyle: React.CSSProperties | undefined;
  if (ready && dims && stageWidth > 0) {
    const k = stageWidth / PORTRAIT_W;
    const s = scaleOf(view, dims);
    const turned = turnedSize(dims, view.rotation);
    const centreX = (PORTRAIT_W / 2 + (turned.w / 2 - view.cx) * s) * k;
    const centreY = (PORTRAIT_H / 2 + (turned.h / 2 - view.cy) * s) * k;
    imageStyle = { width: dims.w, height: dims.h, transform: `translate(${centreX - dims.w / 2}px, ${centreY - dims.h / 2}px) rotate(${view.rotation}deg) scale(${s * k})` };
  }

  return (
    <div className="@container flex flex-col gap-4">
      {load.status === 'error' ? (
        <Alert tone="error">That file is not a picture this browser can open. Choose a JPEG, PNG or WebP photo.</Alert>
      ) : (
        <div className="flex flex-col gap-4 @xl:flex-row @xl:items-start">
          <div className="flex flex-col items-center gap-2 @xl:w-72 @xl:shrink-0">
            <div
              ref={stage}
              tabIndex={0}
              role="group"
              aria-label="Photo framing area"
              aria-describedby={hintId}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerEnd}
              onPointerCancel={onPointerEnd}
              onLostPointerCapture={onPointerEnd}
              onKeyDown={onKeyDown}
              className="relative aspect-[4/5] w-full max-w-[17.5rem] cursor-grab touch-none overflow-hidden rounded-card bg-scrim select-none active:cursor-grabbing @xl:max-w-none"
            >
              {load.status === 'ready' && imageStyle ? (
                <img src={load.url} alt="" draggable={false} style={imageStyle} className="pointer-events-none absolute top-0 left-0 max-w-none origin-center select-none" />
              ) : (
                <span className="absolute inset-0 flex items-center justify-center text-on-scrim">
                  <Loader2 className="size-6 animate-spin" aria-label="Opening the photo" />
                </span>
              )}
              <Guides />
            </div>
            <p id={hintId} className="text-center text-xs text-pretty text-muted">
              Drag to move. Pinch or scroll to zoom. The dashed ring is the round profile photo.
              <span className="sr-only"> Arrow keys move the photo, plus and minus zoom, R turns it.</span>
            </p>
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <div className="flex items-center gap-2">
              <Button variant="outline" size="icon" aria-label="Zoom out" disabled={!ready || view.zoom <= ZOOM_MIN} onClick={() => zoomBy(-ZOOM_STEP)}>
                <Minus aria-hidden />
              </Button>
              <input
                type="range"
                aria-label="Zoom"
                min={ZOOM_MIN}
                max={ZOOM_MAX}
                step={0.01}
                value={view?.zoom ?? ZOOM_MIN}
                disabled={!ready}
                onChange={(e) => update((v, d) => zoomView(v, d, Number(e.target.value)))}
                className="h-11 min-w-0 flex-1 accent-primary"
              />
              <Button variant="outline" size="icon" aria-label="Zoom in" disabled={!ready || view.zoom >= ZOOM_MAX} onClick={() => zoomBy(ZOOM_STEP)}>
                <Plus aria-hidden />
              </Button>
              <output aria-label="Zoom level" className="w-12 shrink-0 text-right text-sm font-semibold tabular-nums">
                {Math.round((view?.zoom ?? 1) * 100)}%
              </output>
            </div>

            {/* One row of 44 px buttons on a phone (keeps the sheet short); a cross-shaped pad beside a labelled Rotate where there is room. */}
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <div role="group" aria-label="Move the photo" className="grid w-fit grid-cols-5 gap-1.5 @xl:grid-cols-3 @xl:gap-1">
                <HoldButton label="Move photo left" disabled={!ready} onStep={() => nudge(-NUDGE, 0)} className="@xl:col-start-1 @xl:row-start-2">
                  <ArrowLeft aria-hidden />
                </HoldButton>
                <HoldButton label="Move photo up" disabled={!ready} onStep={() => nudge(0, -NUDGE)} className="@xl:col-start-2 @xl:row-start-1">
                  <ArrowUp aria-hidden />
                </HoldButton>
                <HoldButton label="Move photo down" disabled={!ready} onStep={() => nudge(0, NUDGE)} className="@xl:col-start-2 @xl:row-start-3">
                  <ArrowDown aria-hidden />
                </HoldButton>
                <HoldButton label="Move photo right" disabled={!ready} onStep={() => nudge(NUDGE, 0)} className="@xl:col-start-3 @xl:row-start-2">
                  <ArrowRight aria-hidden />
                </HoldButton>
                <Button variant="ghost" size="icon" aria-label="Centre the photo and reset the zoom" disabled={!ready} onClick={reset} className="@xl:col-start-2 @xl:row-start-2">
                  <Crosshair aria-hidden />
                </Button>
              </div>
              <Button variant="outline" disabled={!ready} onClick={turn} className="w-11 px-0 @xl:w-auto @xl:px-5">
                <RotateCw aria-hidden />
                <span className="sr-only @xl:not-sr-only">Rotate 90°</span>
              </Button>
            </div>

            {soft ? <p className="text-xs text-pretty text-muted">This crop is enlarged past the photo’s own detail, so it may look soft. Zoom out a little, or use a larger photo.</p> : null}
            {failed ? <Alert tone="error">{failed}</Alert> : null}
          </div>
        </div>
      )}
    </div>
  );
}

/** The ID card's frame is the whole box. Rule-of-thirds hairlines and the ring the round avatar keeps: light over dark so they read on any photo. */
function Guides() {
  const thirds = 'M200 0V750M400 0V750M0 250H600M0 500H600';
  const line = { vectorEffect: 'non-scaling-stroke' } as const;
  return (
    <svg aria-hidden viewBox={`0 0 ${PORTRAIT_W} ${PORTRAIT_H}`} preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full">
      <path d={thirds} fill="none" stroke="#000" strokeOpacity={0.22} strokeWidth={2} {...line} />
      <path d={thirds} fill="none" stroke="#fff" strokeOpacity={0.5} strokeWidth={1} {...line} />
      {/* A round avatar is `object-cover` in a square: the middle PORTRAIT_W x PORTRAIT_W of the 4:5 frame. */}
      <circle cx={PORTRAIT_W / 2} cy={PORTRAIT_H / 2} r={PORTRAIT_W / 2 - 1} fill="none" stroke="#fff" strokeOpacity={0.9} strokeWidth={1.5} strokeDasharray="6 6" {...line} />
      <circle cx={PORTRAIT_W / 2} cy={PORTRAIT_H / 2} r={PORTRAIT_W / 2 - 1} fill="none" stroke="#000" strokeOpacity={0.55} strokeWidth={1.5} strokeDasharray="6 6" strokeDashoffset={6} {...line} />
      <rect x={0} y={0} width={PORTRAIT_W} height={PORTRAIT_H} fill="none" stroke="#000" strokeOpacity={0.12} strokeWidth={2} {...line} />
    </svg>
  );
}

/** A 44 px nudge button: one step on press, then repeating while held (a finger or the mouse). Keyboard activation steps once per press. */
function HoldButton({ label, disabled, onStep, className, children }: { label: string; disabled: boolean; onStep: () => void; className?: string; children: React.ReactNode }) {
  const step = useRef(onStep);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    step.current = onStep;
  });
  const stop = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
  }, []);
  useEffect(() => stop, [stop]);
  const repeat = (delay: number) => {
    timer.current = setTimeout(() => {
      step.current();
      repeat(55);
    }, delay);
  };
  return (
    <Button
      variant="outline"
      size="icon"
      aria-label={label}
      disabled={disabled}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        stop();
        step.current();
        repeat(380);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onClick={(e) => {
        if (e.detail === 0) step.current(); // a click from the keyboard or a screen reader; a pointer already stepped on press
      }}
      onContextMenu={(e) => e.preventDefault()}
      className={cn('touch-manipulation select-none', className)}
    >
      {children}
    </Button>
  );
}

/**
 * The pick, crop and keep-for-adjusting cycle every photo upload shares.
 * `pick(file)` opens the cropper on a freshly chosen file; `onCropped` gets the 600 x 750 result. The chosen file and its framing are
 * kept, so `adjust()` re-opens the same picture where it was left. Spread `cropperProps` onto `<PortraitCropper />`.
 */
export function usePortraitCrop(onCropped: (cropped: File) => void) {
  const [open, setOpen] = useState<{ file: File; framing?: PortraitFraming } | null>(null);
  const [last, setLast] = useState<{ file: File; framing: PortraitFraming } | null>(null);
  const callback = useRef(onCropped);
  useEffect(() => {
    callback.current = onCropped;
  });
  return {
    pick: (file: File) => {
      warmUploadTools(); // ready by the time the picture is framed
      setOpen({ file });
    },
    adjust: () => setOpen(last),
    /** true once a crop was confirmed and its source is still kept. */
    canAdjust: last !== null,
    /** Forget the kept source (the photo was removed or undone). */
    forget: () => setLast(null),
    cropperProps: {
      file: open?.file ?? null,
      initial: open?.framing,
      onConfirm: (cropped: File, framing: PortraitFraming) => {
        if (open) setLast({ file: open.file, framing });
        setOpen(null);
        callback.current(cropped);
      },
      onCancel: () => setOpen(null),
    } satisfies PortraitCropperProps,
  };
}
