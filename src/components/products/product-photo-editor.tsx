'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check, Crop, Crosshair, Eye, FlipHorizontal2, FlipVertical2, Grid3x3, Loader2, RotateCcw, RotateCw, SlidersHorizontal, Sparkles, Undo2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import {
  AUTO_ENHANCE,
  BACKDROP_HEX,
  BRIGHTNESS,
  CONTRAST,
  FRAMES,
  INSET_MAX,
  PRODUCT_ASPECTS,
  SATURATION,
  STRAIGHTEN_MAX,
  ZOOM_MAX,
  ZOOM_MIN,
  averageEdgeColour,
  centreEdit,
  clampEdit,
  defaultEdit,
  drawEdit,
  hasAdjustments,
  isBannerAspect,
  mismatchNote,
  panEdit,
  reframeEdit,
  renderPhotoEdit,
  turnEdit,
  zoomEdit,
  type Aspect,
  type BackdropKind,
  type Dims,
  type FitMode,
  type PhotoEdit,
} from '@/lib/images/photo-edit';

/*
 * Photo studio: frame a product photo to the catalogue tile (1:1, or 4:5) before it is stored, or (with `aspects` = the banner
 * frames) a Home banner to 16:9 or the desktop cinema stage. Guides (banners) draw thirds and what the desktop stage keeps; they
 * are an overlay on the stage and never reach the exported file.
 * Fill crops edge to edge; Fit keeps the whole piece on a studio backdrop. Rotate, flip, straighten, brightness, contrast, saturation.
 * Drag (mouse or finger), pinch or scroll to zoom. A queue handles several files at once ("Photo 2 of 4").
 * The preview is the export: both draw through `drawEdit` (lib/images/photo-edit.ts), so there is no second set of maths.
 * No dependency: Pointer Events and one canvas. The stage is the only dark surface (white furniture needs a dark mat to read).
 */

const PREVIEW_MAX = 1000; // canvas pixels along the longer side of the preview
const SOURCE_PREVIEW_MAX = 1600; // the picture is drawn from a copy no larger than this while editing
const NUDGE = 12; // frame pixels per arrow key
const ZOOM_STEP = 0.1;

export type ProductPhotoEditorProps = {
  /** The pictures to frame, in order. The parent mounts the editor when it has some and unmounts it on complete / cancel. */
  files: File[];
  /** The frames offered, the first is the default. Products: square and 4:5 (the default); Home banners: `BANNER_ASPECTS`. */
  aspects?: readonly Aspect[];
  /** Dialog title. Default "Photo studio". */
  title?: string;
  /** The line under the title while `replacing`. Default: the product form's ("Replaces in the form · Save to keep it"). */
  replaceNote?: string;
  /** Show the Guides switch (thirds and the desktop crop band), on by default when given. Banners. */
  guides?: boolean;
  /** Editing one saved photo: no Skip, no Use original, and the last button reads "Apply & replace". */
  replacing?: boolean;
  /** The finished files, in order. A skipped photo is left out; a bypassed one is the original File. */
  onComplete: (files: File[]) => void;
  onCancel: () => void;
};

export function ProductPhotoEditor({ files, aspects = PRODUCT_ASPECTS, title = 'Photo studio', replaceNote = 'Replaces in the form · Save to keep it', guides = false, replacing = false, onComplete, onCancel }: ProductPhotoEditorProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [index, setIndex] = useState(0);
  const results = useRef<(File | null)[]>([]);
  const leaving = useRef(false);
  const busy = useRef(false); // an export is running: Escape is refused (reported by the Studio)
  const reportBusy = useCallback((b: boolean) => {
    busy.current = b;
  }, []);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (!el.open) el.showModal();
    return () => {
      leaving.current = true;
      if (el.open) el.close(); // hands focus back to the control that opened the studio
    };
  }, []);

  const advance = useCallback(
    (result: File | null) => {
      results.current[index] = result;
      if (index + 1 < files.length) setIndex(index + 1);
      else onComplete(results.current.filter((f): f is File => !!f));
    },
    [files.length, index, onComplete],
  );

  const file = files[index];
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault(); // Escape: leave through our own path so the queue is dropped in one place
        if (!busy.current) onCancel(); // ...and never in the middle of an export
      }}
      onClose={(e) => {
        if (e.target === e.currentTarget && !leaving.current) onCancel();
      }}
      // A floating card on every screen (the dimmed, blurred form stays visible around it), larger from `lg`. The backdrop is the shared one.
      className="modal-dialog fixed inset-0 m-auto h-[calc(100dvh-1.25rem)] max-h-none w-[calc(100%-1.25rem)] max-w-none overflow-hidden rounded-panel border border-line bg-surface p-0 text-left text-ink shadow-modal lg:h-[min(50rem,calc(100dvh-3rem))] lg:w-[min(72rem,calc(100vw-3rem))] lg:rounded-gallery"
    >
      <Studio
        key={`${index}:${file.name}:${file.size}:${file.lastModified}`}
        file={file}
        titleId={titleId}
        position={index + 1}
        total={files.length}
        replacing={replacing}
        aspects={aspects}
        title={title}
        replaceNote={replaceNote}
        guides={guides}
        onApply={advance}
        onBypass={() => advance(file)}
        onSkip={() => advance(null)}
        onCancel={onCancel}
        onBusyChange={reportBusy}
      />
    </dialog>
  );
}

/** `source` is what the live preview draws (a copy of at most 1600 px); `full` is the whole picture, for the export. */
type Loaded = { source: CanvasImageSource; full: CanvasImageSource; dims: Dims; edge: string; release: () => void };
type Load = { status: 'loading' } | { status: 'error' } | ({ status: 'ready' } & Loaded);
type Point = { x: number; y: number };
type Tab = 'crop' | 'turn' | 'adjust';

/** Opens the file upright (EXIF applied), keeps a copy of at most 1600 px for the live preview and samples the edge colour. */
async function loadPicture(file: File): Promise<Loaded> {
  let full: ImageBitmap | HTMLImageElement;
  let url: string | null = null;
  try {
    full = await createImageBitmap(file); // upright: `imageOrientation` defaults to from-image
  } catch {
    // Browsers without createImageBitmap for this format: an <img> still decodes it upright.
    url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    await img.decode();
    full = img;
  }
  const w = full instanceof HTMLImageElement ? full.naturalWidth : full.width;
  const h = full instanceof HTMLImageElement ? full.naturalHeight : full.height;
  if (!w || !h) throw new Error('empty');
  const dims = { w, h };

  let source: CanvasImageSource = full;
  const shrink = Math.min(1, SOURCE_PREVIEW_MAX / Math.max(w, h));
  const parts: HTMLCanvasElement[] = [];
  if (shrink < 1) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * shrink));
    c.height = Math.max(1, Math.round(h * shrink));
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(full, 0, 0, c.width, c.height);
      source = c;
      parts.push(c);
    }
  }

  const sample = document.createElement('canvas');
  const k = 64 / Math.max(w, h);
  sample.width = Math.max(2, Math.round(w * k));
  sample.height = Math.max(2, Math.round(h * k));
  const sctx = sample.getContext('2d', { willReadFrequently: true });
  let edge: string = BACKDROP_HEX.white;
  if (sctx) {
    sctx.drawImage(full, 0, 0, sample.width, sample.height);
    edge = averageEdgeColour(sctx.getImageData(0, 0, sample.width, sample.height).data, sample.width, sample.height);
  }
  sample.width = sample.height = 0;

  return {
    source,
    full,
    dims,
    edge,
    release: () => {
      parts.forEach((c) => (c.width = c.height = 0));
      if (full instanceof HTMLImageElement) full.src = '';
      else full.close();
      if (url) URL.revokeObjectURL(url);
    },
  };
}

function Studio({
  file,
  titleId,
  position,
  total,
  replacing,
  aspects,
  title,
  replaceNote,
  guides,
  onApply,
  onBypass,
  onSkip,
  onCancel,
  onBusyChange,
}: {
  file: File;
  titleId: string;
  position: number;
  total: number;
  replacing: boolean;
  aspects: readonly Aspect[];
  title: string;
  replaceNote: string;
  guides: boolean;
  onApply: (edited: File) => void;
  onBypass: () => void;
  onSkip: () => void;
  onCancel: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const loaded = useRef<Loaded | null>(null);
  const editRef = useRef<PhotoEdit>(defaultEdit(aspects[0]));
  const [showGuides, setShowGuides] = useState(guides);
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<{ edit: PhotoEdit; pts: Point[] } | null>(null);
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [edit, setEdit] = useState<PhotoEdit>(editRef.current);
  const [tab, setTab] = useState<Tab>('crop');
  const [compare, setCompare] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [size, setSize] = useState(0);
  const hintId = useId();

  useEffect(() => {
    onBusyChange(busy);
    return () => onBusyChange(false);
  }, [busy, onBusyChange]);

  useEffect(() => {
    let alive = true;
    let mine: Loaded | null = null;
    loadPicture(file).then(
      (l) => {
        if (!alive) return l.release();
        mine = l;
        loaded.current = l;
        const first = clampEdit(editRef.current, l.dims);
        editRef.current = first;
        setEdit(first);
        setLoad({ status: 'ready', ...l });
      },
      () => alive && setLoad({ status: 'error' }),
    );
    return () => {
      alive = false;
      loaded.current = null;
      mine?.release();
    };
  }, [file]);

  const ready = load.status === 'ready';
  const dims = ready ? load.dims : null;
  const frameSize = FRAMES[edit.aspect];

  // Canvas resolution follows the frame's on-screen size (device pixels, capped), so it is crisp but never huge on a phone.
  useEffect(() => {
    const el = frame.current;
    if (!el || !ready) return;
    const measure = () => setSize(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ready, edit.aspect]);

  useEffect(() => {
    const cv = canvas.current;
    const l = loaded.current;
    if (!cv || !l || !size) return;
    const f = FRAMES[edit.aspect];
    const px = Math.min(PREVIEW_MAX, Math.round(size * Math.min(window.devicePixelRatio || 1, 2)));
    const w = Math.max(2, f.w >= f.h ? px : Math.round((px * f.w) / f.h));
    const h = Math.max(2, Math.round((w * f.h) / f.w));
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    const id = requestAnimationFrame(() => drawEdit(cv, l.source, l.dims, edit, l.edge, compare));
    return () => cancelAnimationFrame(id);
  }, [edit, compare, size, load.status]);

  // Keyboard users land on the framing area. A beat later: the dialog has opened by then.
  useEffect(() => {
    if (!ready) return;
    const id = setTimeout(() => frame.current?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(id);
  }, [ready]);

  const commit = useCallback((next: PhotoEdit) => {
    editRef.current = next;
    setEdit(next);
  }, []);
  const update = useCallback(
    (fn: (e: PhotoEdit, d: Dims) => PhotoEdit) => {
      const l = loaded.current;
      if (l) commit(fn(editRef.current, l.dims));
    },
    [commit],
  );

  // The wheel needs a non-passive listener to stop the page scrolling underneath.
  useEffect(() => {
    const el = frame.current;
    if (!el || !ready) return;
    const onWheel = (e: WheelEvent) => {
      const l = loaded.current;
      if (!l) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const gain = e.ctrlKey ? 0.01 : 0.0018;
      const r = el.getBoundingClientRect();
      const f = FRAMES[editRef.current.aspect];
      commit(zoomEdit(editRef.current, l.dims, editRef.current.zoom * Math.exp(-e.deltaY * unit * gain), ((e.clientX - r.left) * f.w) / r.width, ((e.clientY - r.top) * f.h) / r.height));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [commit, ready, edit.aspect]);

  const framePoint = (e: React.PointerEvent): Point => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = FRAMES[editRef.current.aspect];
    return { x: ((e.clientX - r.left) * f.w) / r.width, y: ((e.clientY - r.top) * f.h) / r.height };
  };
  // Every time the set of fingers changes, the gesture starts again from the edit as it is now: no jump when one lifts.
  const rebase = () => {
    gesture.current = { edit: editRef.current, pts: [...pointers.current.values()] };
    setDragging(pointers.current.size > 0);
  };

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if ((e.pointerType === 'mouse' && e.button !== 0) || !loaded.current || pointers.current.size >= 2) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone (a very quick tap); the gesture still works while it stays over the frame.
    }
    pointers.current.set(e.pointerId, framePoint(e));
    rebase();
  }
  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const l = loaded.current;
    const g = gesture.current;
    if (!pointers.current.has(e.pointerId) || !g || !l) return;
    pointers.current.set(e.pointerId, framePoint(e));
    const now = [...pointers.current.values()];
    if (now.length === 1 && g.pts.length === 1) {
      commit(panEdit(g.edit, l.dims, now[0].x - g.pts[0].x, now[0].y - g.pts[0].y));
    } else if (now.length === 2 && g.pts.length === 2) {
      const before = Math.hypot(g.pts[0].x - g.pts[1].x, g.pts[0].y - g.pts[1].y) || 1;
      const after = Math.hypot(now[0].x - now[1].x, now[0].y - now[1].y);
      const from = { x: (g.pts[0].x + g.pts[1].x) / 2, y: (g.pts[0].y + g.pts[1].y) / 2 };
      const to = { x: (now[0].x + now[1].x) / 2, y: (now[0].y + now[1].y) / 2 };
      commit(panEdit(zoomEdit(g.edit, l.dims, g.edit.zoom * (after / before), from.x, from.y), l.dims, to.x - from.x, to.y - from.y));
    }
  }
  function onPointerEnd(e: React.PointerEvent<HTMLDivElement>) {
    if (pointers.current.delete(e.pointerId)) rebase();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const step = NUDGE * (e.shiftKey ? 5 : 1);
    const actions: Record<string, () => void> = {
      ArrowLeft: () => update((v, d) => panEdit(v, d, -step, 0)),
      ArrowRight: () => update((v, d) => panEdit(v, d, step, 0)),
      ArrowUp: () => update((v, d) => panEdit(v, d, 0, -step)),
      ArrowDown: () => update((v, d) => panEdit(v, d, 0, step)),
      '+': () => update((v, d) => zoomEdit(v, d, v.zoom + ZOOM_STEP)),
      '=': () => update((v, d) => zoomEdit(v, d, v.zoom + ZOOM_STEP)),
      '-': () => update((v, d) => zoomEdit(v, d, v.zoom - ZOOM_STEP)),
      _: () => update((v, d) => zoomEdit(v, d, v.zoom - ZOOM_STEP)),
      '0': () => update(centreEdit),
      r: () => update((v, d) => turnEdit(v, d, 90)),
      R: () => update((v, d) => turnEdit(v, d, 90)),
    };
    const action = actions[e.key];
    if (!action) return;
    e.preventDefault();
    action();
  }

  async function apply() {
    const l = loaded.current;
    if (!l || busy) return;
    setBusy(true);
    setFailed(null);
    try {
      onApply(await renderPhotoEdit(l.full, l.dims, editRef.current, l.edge, file.name));
    } catch {
      setFailed('The photo could not be exported. Try “Use original”, or a different picture.');
      setBusy(false);
    }
  }

  const note = dims ? mismatchNote(dims, edit.aspect) : null;
  const last = position === total;
  const multi = total > 1;
  const set = (patch: Partial<PhotoEdit>) => update((v, d) => clampEdit({ ...v, ...patch }, d));
  const resetAll = () => commit(defaultEdit(aspects[0]));
  const touched = ready && JSON.stringify(edit) !== JSON.stringify(defaultEdit(aspects[0]));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-2 border-b border-line px-4 py-2">
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="font-display text-lg leading-tight font-bold tracking-[-0.02em]">
            {title}
          </h2>
          <p className="truncate text-xs text-muted tabular-nums" aria-live="polite">
            {multi ? `Photo ${position} of ${total} · ` : ''}
            {replacing ? `${replaceNote} · ` : ''}
            {file.name}
          </p>
        </div>
        <Button
          variant="ghost"
          disabled={!ready || busy}
          aria-label="Hold to compare with the original"
          title="Hold to compare with the original"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture?.(e.pointerId);
            setCompare(true);
          }}
          onPointerUp={() => setCompare(false)}
          onPointerCancel={() => setCompare(false)}
          onLostPointerCapture={() => setCompare(false)}
          onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && setCompare(true)}
          onKeyUp={() => setCompare(false)}
          onBlur={() => setCompare(false)}
          onContextMenu={(e) => e.preventDefault()}
          className="min-w-11 touch-none px-3 select-none sm:px-4"
        >
          <Eye aria-hidden />
          <span className="sr-only sm:not-sr-only">Hold to compare</span>
        </Button>
        {guides ? (
          <Button
            variant="ghost"
            disabled={!ready}
            aria-pressed={showGuides}
            aria-label="Guides"
            title="Guides: thirds and what the desktop stage keeps"
            onClick={() => setShowGuides((v) => !v)}
            className={cn('min-w-11 px-3 sm:px-4', showGuides && 'bg-tint text-ink')}
          >
            <Grid3x3 aria-hidden />
            <span className="sr-only sm:not-sr-only">Guides</span>
          </Button>
        ) : null}
        <Button variant="ghost" disabled={!touched || busy} aria-label="Reset all changes" title="Reset all changes" onClick={resetAll} className="min-w-11 px-3 sm:px-4">
          <Undo2 aria-hidden />
          <span className="sr-only sm:not-sr-only">Reset all</span>
        </Button>
        <Button variant="ghost" size="icon" aria-label="Cancel" title="Cancel" disabled={busy} onClick={onCancel}>
          <X aria-hidden />
        </Button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* The stage: the one dark surface, so a white sofa on a white sheet still shows its edge. */}
        <div className="relative flex min-h-[10rem] flex-1 items-center justify-center bg-scrim p-3 [container-type:size] sm:min-h-[14rem]">
          {load.status === 'error' ? (
            <div className="max-w-sm text-on-scrim">
              <Alert tone="error">That file is not a picture this browser can open for editing. Choose “Use original” to send it as it is, or pick a JPEG, PNG or WebP photo.</Alert>
            </div>
          ) : (
            <div
              ref={frame}
              tabIndex={ready ? 0 : -1}
              role="group"
              aria-label="Photo framing area"
              aria-describedby={hintId}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerEnd}
              onPointerCancel={onPointerEnd}
              onLostPointerCapture={onPointerEnd}
              onKeyDown={onKeyDown}
              style={{ aspectRatio: `${frameSize.w} / ${frameSize.h}`, width: `min(100cqw, 100cqh * ${frameSize.w / frameSize.h})` }}
              className="relative cursor-grab touch-none overflow-hidden bg-[#1b1a18] outline-1 outline-offset-0 outline-white/30 select-none active:cursor-grabbing"
            >
              <canvas ref={canvas} className="absolute inset-0 size-full" aria-hidden />
              {ready ? null : (
                <span className="absolute inset-0 flex items-center justify-center text-on-scrim">
                  <Loader2 className="size-6 animate-spin" aria-label="Opening the photo" />
                </span>
              )}
              <Thirds show={(dragging || showGuides) && !compare} />
              {showGuides && !compare && ready ? <BannerGuides aspect={edit.aspect} /> : null}
              {compare ? <span className="pointer-events-none absolute top-2 left-2 rounded-tag bg-scrim/70 px-2 py-1 text-xs font-semibold text-on-scrim">Original</span> : null}
            </div>
          )}
        </div>

        <div className="flex h-[35dvh] min-h-0 shrink-0 sm:h-[38dvh] flex-col border-t border-line lg:h-auto lg:w-[22.5rem] lg:border-t-0 lg:border-l">
          <div className="px-4 pt-3">
            <p id={hintId} className="sr-only">
              Drag to move the photo. Pinch or scroll to zoom. Arrow keys move it, plus and minus zoom, R turns it.
            </p>
            {note ? <p className="mb-2 w-fit max-w-full rounded-full bg-tint px-3 py-1 text-xs font-medium text-ink-2 [overflow-wrap:anywhere]">{note}</p> : null}
            <div role="tablist" aria-label="Photo tools" className="grid grid-cols-3 gap-1 rounded-full bg-tint p-1">
              <TabButton id="crop" tab={tab} onTab={setTab} icon={<Crop aria-hidden />}>
                Crop & Fit
              </TabButton>
              <TabButton id="turn" tab={tab} onTab={setTab} icon={<RotateCw aria-hidden />}>
                Rotate & Flip
              </TabButton>
              <TabButton id="adjust" tab={tab} onTab={setTab} icon={<SlidersHorizontal aria-hidden />}>
                Adjust
              </TabButton>
            </div>
          </div>

          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
            {tab === 'crop' ? (
              <CropPanel aspects={aspects} edit={edit} edge={ready ? load.edge : BACKDROP_HEX.white} disabled={!ready} onReframe={(patch) => update((v, d) => reframeEdit(v, d, patch))} onBackdrop={(backdrop) => set({ backdrop })} onZoom={(z) => update((v, d) => zoomEdit(v, d, z))} onInset={(i) => set({ inset: i })} onCentre={() => update(centreEdit)} />
            ) : tab === 'turn' ? (
              <TurnPanel edit={edit} disabled={!ready} onTurn={(by) => update((v, d) => turnEdit(v, d, by))} onFlip={(axis) => set(axis === 'h' ? { flipH: !editRef.current.flipH } : { flipV: !editRef.current.flipV })} onStraighten={(deg) => set({ straighten: deg })} />
            ) : (
              <AdjustPanel edit={edit} disabled={!ready} onChange={(patch) => set(patch)} />
            )}
            {failed ? (
              <div className="mt-3">
                <Alert tone="error">{failed}</Alert>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <footer className="grid grid-cols-2 gap-2 border-t border-line bg-surface px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:flex sm:items-center sm:justify-end">
        <Button className="col-span-2 sm:order-3 sm:min-w-44" disabled={!ready || busy} onClick={apply}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}
          {busy ? 'Working…' : replacing ? 'Apply & replace' : last ? 'Apply & Upload' : 'Apply & Next'}
        </Button>
        {replacing ? null : (
          <>
            <Button variant="outline" disabled={busy} onClick={onBypass} className="sm:order-2">
              Use original
            </Button>
            {multi ? (
              <Button variant="outline" disabled={busy} onClick={onSkip} className="sm:order-1 sm:mr-auto">
                Skip photo
              </Button>
            ) : null}
          </>
        )}
      </footer>
    </div>
  );
}

function Thirds({ show }: { show: boolean }) {
  const lines = 'M33.333 0V100M66.667 0V100M0 33.333H100M0 66.667H100';
  const line = { vectorEffect: 'non-scaling-stroke' } as const;
  return (
    <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className={cn('pointer-events-none absolute inset-0 size-full transition-opacity duration-150', show ? 'opacity-100' : 'opacity-0')}>
      <path d={lines} fill="none" stroke="#000" strokeOpacity={0.25} strokeWidth={2} {...line} />
      <path d={lines} fill="none" stroke="#fff" strokeOpacity={0.6} strokeWidth={1} {...line} />
    </svg>
  );
}

/** Shape of the desktop Home stage (the 1440 x 900 screen: 1344 x 594), the only size that crops a banner (below 1280px it is shown whole). */
const DESKTOP_STAGE = 1344 / 594;

/**
 * Banner guides, over the stage only (never exported): on a 16:9 banner the band the desktop stage keeps when the focal point is in
 * the middle (it can be moved afterwards with the pin); phones and tablets show the whole banner, with their dots, Explore and bar
 * outside the picture. A cinema banner is the desktop stage's own shape, so nothing is cut there.
 */
function BannerGuides({ aspect }: { aspect: Aspect }) {
  if (!isBannerAspect(aspect)) return null;
  const f = FRAMES[aspect];
  const keep = Math.min(1, f.w / f.h / DESKTOP_STAGE);
  const cut = ((1 - keep) / 2) * 100;
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0">
      {cut > 0.5 ? (
        <>
          <span className="absolute inset-x-0 top-0 bg-scrim/45" style={{ height: `${cut}%` }} />
          <span className="absolute inset-x-0 bottom-0 bg-scrim/45" style={{ height: `${cut}%` }} />
          <span className="absolute inset-x-0 border-y border-dashed border-on-scrim/80" style={{ top: `${cut}%`, bottom: `${cut}%` }} />
        </>
      ) : null}
      <span className="absolute top-2 left-2 rounded-tag bg-scrim/70 px-2 py-1 text-[11px] font-semibold text-on-scrim">
        {cut > 0.5 ? 'Desktop shows the band' : 'Fills the desktop stage'}
      </span>
    </span>
  );
}

function TabButton({ id, tab, onTab, icon, children }: { id: Tab; tab: Tab; onTab: (t: Tab) => void; icon: React.ReactNode; children: React.ReactNode }) {
  const active = tab === id;
  return (
    <button
      type="button"
      role="tab"
      id={`tab-${id}`}
      aria-selected={active}
      aria-controls={`panel-${id}`}
      onClick={() => onTab(id)}
      className={cn('press-sm flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-full px-1 text-[13px] font-semibold [&_svg]:size-4 [&_svg]:shrink-0 lg:[&_svg]:hidden', active ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink')}
    >
      {icon}
      <span className="truncate">{children}</span>
    </button>
  );
}

function Segmented<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: { id: T; label: string; hint?: string }[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-1.5">
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(o.id)}
            className={cn('press-sm flex min-h-11 flex-col items-center justify-center rounded-field border px-2 py-1 text-center text-[13px] leading-tight font-semibold disabled:opacity-45', on ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink hover:bg-tint')}
          >
            {o.label}
            {o.hint ? <span className={cn('text-[11px] font-medium', on ? 'text-on-primary/80' : 'text-muted')}>{o.hint}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

function Slider({ label, value, min, max, step = 1, format, onChange, disabled }: { label: string; value: number; min: number; max: number; step?: number; format: (v: number) => string; onChange: (v: number) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex flex-col">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-[13px] font-semibold">
          {label}
        </label>
        <output htmlFor={id} className="text-[13px] font-semibold text-ink-2 tabular-nums">
          {format(value)}
        </output>
      </div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} className="h-11 w-full min-w-0 accent-primary" />
    </div>
  );
}

const pct = (v: number) => `${Math.round(v)}%`;

const ASPECT_OPTION: Record<Aspect, { label: string; hint: string }> = {
  square: { label: '1:1 Square', hint: 'Recommended' },
  portrait: { label: '4:5 Portrait', hint: 'Tall pieces' },
  banner: { label: '16:9 Banner', hint: 'Recommended' },
  cinema: { label: 'Cinema', hint: 'Desktop stage' },
};

function CropPanel({ aspects, edit, edge, disabled, onReframe, onBackdrop, onZoom, onInset, onCentre }: { aspects: readonly Aspect[]; edit: PhotoEdit; edge: string; disabled: boolean; onReframe: (patch: Partial<Pick<PhotoEdit, 'aspect' | 'mode'>>) => void; onBackdrop: (b: BackdropKind) => void; onZoom: (z: number) => void; onInset: (i: number) => void; onCentre: () => void }) {
  const chips: { id: BackdropKind; label: string; colour: string }[] = [
    { id: 'white', label: 'Pure white', colour: BACKDROP_HEX.white },
    { id: 'stone', label: 'Studio stone', colour: BACKDROP_HEX.stone },
    { id: 'edge', label: 'Auto edge', colour: edge },
  ];
  return (
    <div className="flex flex-col gap-4">
      <Segmented<Aspect>
        label="Frame shape"
        value={edit.aspect}
        disabled={disabled}
        onChange={(aspect) => onReframe({ aspect })}
        options={aspects.map((a) => ({ id: a, ...ASPECT_OPTION[a] }))}
      />
      <Segmented<FitMode>
        label="Fill or fit"
        value={edit.mode}
        disabled={disabled}
        onChange={(mode) => onReframe({ mode })}
        options={[
          { id: 'fill', label: 'Fill (crop)', hint: 'Edge to edge' },
          { id: 'fit', label: 'Fit (no cut-off)', hint: 'Whole piece' },
        ]}
      />
      {edit.mode === 'fit' ? (
        <div className="flex flex-col gap-2">
          <div role="radiogroup" aria-label="Backdrop" className="grid grid-cols-3 gap-1.5">
            {chips.map((c) => (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={edit.backdrop === c.id}
                disabled={disabled}
                onClick={() => onBackdrop(c.id)}
                className={cn('press-sm flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-field border px-1 py-1 text-[12px] leading-tight font-semibold', edit.backdrop === c.id ? 'border-primary bg-tint text-ink ring-1 ring-primary' : 'border-line bg-surface text-ink-2 hover:bg-tint')}
              >
                <span className="size-4 rounded-full border border-line-strong" style={{ background: c.colour }} />
                {c.label}
              </button>
            ))}
          </div>
          <Slider label="Padding" value={Math.round(edit.inset * 100)} min={0} max={Math.round(INSET_MAX * 100)} format={(v) => `${v}%`} disabled={disabled} onChange={(v) => onInset(v / 100)} />
        </div>
      ) : null}
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Slider label="Zoom" value={edit.zoom} min={ZOOM_MIN} max={ZOOM_MAX} step={0.01} format={(v) => `${v.toFixed(1)}×`} disabled={disabled} onChange={onZoom} />
        </div>
        <Button variant="outline" disabled={disabled} onClick={onCentre} aria-label="Centre the photo and reset the zoom">
          <Crosshair aria-hidden /> Center
        </Button>
      </div>
    </div>
  );
}

function TurnPanel({ edit, disabled, onTurn, onFlip, onStraighten }: { edit: PhotoEdit; disabled: boolean; onTurn: (by: 90 | -90) => void; onFlip: (axis: 'h' | 'v') => void; onStraighten: (deg: number) => void }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" disabled={disabled} onClick={() => onTurn(-90)}>
          <RotateCcw aria-hidden /> Rotate 90° left
        </Button>
        <Button variant="outline" disabled={disabled} onClick={() => onTurn(90)}>
          <RotateCw aria-hidden /> Rotate 90° right
        </Button>
        <Button variant="outline" disabled={disabled} aria-pressed={edit.flipH} onClick={() => onFlip('h')} className={cn(edit.flipH && 'border-primary bg-tint')}>
          <FlipHorizontal2 aria-hidden /> Flip horizontal
        </Button>
        <Button variant="outline" disabled={disabled} aria-pressed={edit.flipV} onClick={() => onFlip('v')} className={cn(edit.flipV && 'border-primary bg-tint')}>
          <FlipVertical2 aria-hidden /> Flip vertical
        </Button>
      </div>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Slider label="Straighten" value={edit.straighten} min={-STRAIGHTEN_MAX} max={STRAIGHTEN_MAX} step={0.1} format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}°`} disabled={disabled} onChange={onStraighten} />
        </div>
        <Button variant="outline" disabled={disabled || edit.straighten === 0} onClick={() => onStraighten(0)} aria-label="Reset straighten to 0 degrees">
          0°
        </Button>
      </div>
      <p className="hidden text-xs text-pretty text-muted sm:block">Straightening turns the photo a little and zooms in just enough to keep the frame full.</p>
    </div>
  );
}

function AdjustPanel({ edit, disabled, onChange }: { edit: PhotoEdit; disabled: boolean; onChange: (patch: Partial<PhotoEdit>) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <Slider label="Brightness" value={edit.brightness} min={BRIGHTNESS.min} max={BRIGHTNESS.max} format={pct} disabled={disabled} onChange={(v) => onChange({ brightness: v })} />
      <Slider label="Contrast" value={edit.contrast} min={CONTRAST.min} max={CONTRAST.max} format={pct} disabled={disabled} onChange={(v) => onChange({ contrast: v })} />
      <Slider label="Saturation" value={edit.saturation} min={SATURATION.min} max={SATURATION.max} format={pct} disabled={disabled} onChange={(v) => onChange({ saturation: v })} />
      <div className="grid grid-cols-2 gap-2 pt-1">
        <Button variant="outline" disabled={disabled} onClick={() => onChange({ ...AUTO_ENHANCE })}>
          <Sparkles aria-hidden /> Auto enhance
        </Button>
        <Button variant="outline" disabled={disabled || !hasAdjustments(edit)} onClick={() => onChange({ brightness: 100, contrast: 100, saturation: 100 })}>
          <Undo2 aria-hidden /> Reset adjustments
        </Button>
      </div>
    </div>
  );
}
