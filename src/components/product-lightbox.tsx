'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X, ZoomIn, ZoomOut } from 'lucide-react';
import { OutOfStockLabel } from '@/components/out-of-stock-mark';
import { cn } from '@/lib/utils';

const TAP_ZOOM = 2.5;
const MAX_ZOOM = 4;
const DOUBLE_TAP_MS = 300;
const TAP_SLOP = 10;

type Point = { x: number; y: number };
type View = { scale: number; x: number; y: number };
const REST: View = { scale: 1, x: 0, y: 0 };

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Full-screen photos of one colour, on a native modal <dialog> (focus stays inside, Escape closes, focus goes back to the
 * photo that opened it). Swipe is the browser's own scroll-snap; double tap zooms to 2.5×, two fingers pinch up to 4×, one
 * finger pans while zoomed (swipe is off then). ← → step, thumbnails jump. The zoom is written straight to the image, so a
 * moving finger never re-renders. No dependency: the CSP allows none.
 */
export function ProductLightbox({
  images,
  alt,
  start,
  onClose,
  overlay,
  outOfStock = false,
  outOfStockLabel,
}: {
  images: string[];
  alt: string;
  start: number;
  /** The product or selected colour is out of stock: its badge sits in the top bar, between the counter and the controls. */
  outOfStock?: boolean;
  /** Override pill label when only the selected colour is out of stock. */
  outOfStockLabel?: string;
  /** The photo that was on screen, so the gallery underneath can follow. */
  onClose: (index: number) => void;
  /** Drawn over the photos, inside the dialog (the dealer watermark). Never takes a touch. */
  overlay?: React.ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const photos = useRef<(HTMLImageElement | null)[]>([]);
  const [index, setIndex] = useState(start);
  const [zoomed, setZoomed] = useState(false);
  const indexRef = useRef(start);
  const view = useRef<View>(REST);
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<{ view: View; at: Point; span: number } | null>(null);
  const tap = useRef({ down: { x: 0, y: 0 }, moved: false, last: 0, lastAt: { x: 0, y: 0 } });

  /** A pointer position measured from the centre of the track, which is also the centre of the photo at rest. */
  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = track.current!.getBoundingClientRect();
    return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
  };

  /** Keeps the photo itself (not its letterbox) from being dragged off the screen. */
  const apply = useCallback((next: View, animate = false) => {
    const img = photos.current[indexRef.current];
    const box = track.current;
    if (!img || !box) return;
    const scale = clamp(next.scale, 1, MAX_ZOOM);
    const ratio = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1;
    const W = box.clientWidth;
    const H = box.clientHeight;
    const width = Math.min(W, H * ratio);
    const height = Math.min(H, W / ratio);
    const maxX = Math.max(0, (width * scale - W) / 2);
    const maxY = Math.max(0, (height * scale - H) / 2);
    view.current = scale === 1 ? REST : { scale, x: clamp(next.x, -maxX, maxX), y: clamp(next.y, -maxY, maxY) };
    img.style.transition = animate && !reducedMotion() ? 'transform 240ms var(--ease-arch)' : 'none';
    img.style.transform = scale === 1 ? '' : `translate3d(${view.current.x}px, ${view.current.y}px, 0) scale(${scale})`;
    setZoomed(scale > 1);
  }, []);

  /** Zoom to `scale` keeping the point under the finger where it is. */
  const zoomAt = useCallback(
    (at: Point, scale: number) => {
      const v = view.current;
      const k = scale / v.scale;
      apply({ scale, x: at.x - (at.x - v.x) * k, y: at.y - (at.y - v.y) * k }, true);
    },
    [apply],
  );

  const toggleZoom = useCallback((at: Point) => (view.current.scale > 1 ? apply(REST, true) : zoomAt(at, TAP_ZOOM)), [apply, zoomAt]);

  const go = useCallback(
    (i: number, smooth = true) => {
      const box = track.current;
      if (!box) return;
      const next = clamp(i, 0, images.length - 1);
      apply(REST);
      box.scrollTo({ left: next * box.clientWidth, behavior: smooth && !reducedMotion() ? 'smooth' : 'instant' });
    },
    [apply, images.length],
  );

  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el || el.open) return;
    el.showModal();
    go(start, false);
    track.current?.focus();
  }, [go, start]);

  useEffect(() => {
    const box = track.current;
    if (!box) return;
    // Two fingers are ours: without this the browser may scroll the strip or zoom the whole page under the pinch.
    const hold = (e: TouchEvent) => {
      if (e.touches.length > 1 && e.cancelable) e.preventDefault();
    };
    // A turned tablet: back to rest, on the same photo.
    const resized = () => go(indexRef.current, false);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    box.addEventListener('touchmove', hold, { passive: false });
    window.addEventListener('resize', resized);
    return () => {
      box.removeEventListener('touchmove', hold);
      window.removeEventListener('resize', resized);
      document.body.style.overflow = overflow;
    };
  }, [go]);

  const beginGesture = () => {
    const [a, b] = [...pointers.current.values()];
    if (!a) gesture.current = null;
    else gesture.current = { view: view.current, at: b ? middle(a, b) : a, span: b ? distance(a, b) : 0 };
  };

  function onPointerDown(e: React.PointerEvent) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pointers.current.set(e.pointerId, local(e));
    if (pointers.current.size === 1) {
      tap.current.down = local(e);
      tap.current.moved = false;
    } else tap.current.moved = true;
    // While zoomed or pinching, keep the pointer even when it leaves the photo.
    if (view.current.scale > 1 || pointers.current.size > 1) e.currentTarget.setPointerCapture(e.pointerId);
    beginGesture();
  }

  function onPointerMove(e: React.PointerEvent) {
    if (!pointers.current.has(e.pointerId)) return;
    const at = local(e);
    pointers.current.set(e.pointerId, at);
    if (distance(at, tap.current.down) > TAP_SLOP) tap.current.moved = true;
    const g = gesture.current;
    if (!g) return;
    const [a, b] = [...pointers.current.values()];
    if (b && g.span > 0) {
      const scale = clamp(g.view.scale * (distance(a, b) / g.span), 1, MAX_ZOOM);
      const k = scale / g.view.scale;
      const now = middle(a, b);
      apply({ scale, x: now.x - (g.at.x - g.view.x) * k, y: now.y - (g.at.y - g.view.y) * k });
    } else if (view.current.scale > 1) {
      apply({ scale: g.view.scale, x: g.view.x + a.x - g.at.x, y: g.view.y + a.y - g.at.y });
    }
  }

  function endPointer(e: React.PointerEvent, cancelled: boolean) {
    if (!pointers.current.delete(e.pointerId)) return;
    beginGesture(); // a finger lifted from a pinch carries on as a pan
    if (pointers.current.size) return;
    if (cancelled) return; // the browser took it for a swipe
    if (view.current.scale > 1 && view.current.scale < 1.05) apply(REST, true);
    if (tap.current.moved) return;
    const at = local(e);
    const now = Date.now();
    if (now - tap.current.last < DOUBLE_TAP_MS && distance(at, tap.current.lastAt) < 32) {
      tap.current.last = 0;
      toggleZoom(at);
    } else {
      tap.current.last = now;
      tap.current.lastAt = at;
    }
  }

  const close = () => dialog.current?.close();
  const control = 'press-sm flex size-11 items-center justify-center rounded-full text-on-scrim hover:bg-on-scrim/12 focus-visible:outline-on-scrim';

  return (
    <dialog
      ref={dialog}
      aria-label={`${alt}, full screen`}
      onClose={() => onClose(indexRef.current)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') go(indexRef.current - 1);
        else if (e.key === 'ArrowRight') go(indexRef.current + 1);
        else return;
        e.preventDefault();
      }}
      className="fade-in fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-scrim p-0 text-on-scrim backdrop:bg-scrim"
    >
      <div className="flex h-full flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
        <div className="flex items-center justify-between gap-3 px-3 py-2">
          <p aria-live="polite" className="pl-2 text-sm font-semibold tabular-nums">
            {index + 1} / {images.length}
          </p>
          {/* The photo stays sharp; the status lives in the chrome, never over the furniture. */}
          {outOfStock ? <OutOfStockLabel label={outOfStockLabel} tone="scrim" className="min-w-0 flex-1 justify-center" /> : null}
          <div className="flex items-center gap-1">
            <button type="button" aria-label={zoomed ? 'Zoom out' : 'Zoom in'} onClick={() => toggleZoom({ x: 0, y: 0 })} className={control}>
              {zoomed ? <ZoomOut className="size-5" aria-hidden /> : <ZoomIn className="size-5" aria-hidden />}
            </button>
            <button type="button" aria-label="Close" onClick={close} className={control}>
              <X className="size-5" aria-hidden />
            </button>
          </div>
        </div>

        <div className="relative min-h-0 flex-1">
          <div
            ref={track}
            tabIndex={-1}
            onScroll={(e) => {
              const el = e.currentTarget;
              const i = clamp(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)), 0, images.length - 1);
              if (i === indexRef.current) return;
              apply(REST);
              indexRef.current = i;
              setIndex(i);
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(e) => endPointer(e, false)}
            onPointerCancel={(e) => endPointer(e, true)}
            className={cn(
              'flex size-full overscroll-contain select-none no-scrollbar focus:outline-none',
              zoomed ? 'cursor-grab touch-none overflow-hidden' : 'snap-x snap-mandatory touch-pan-x overflow-x-auto overflow-y-hidden',
            )}
          >
            {images.map((src, i) => (
              <div key={src} className="size-full shrink-0 snap-center snap-always overflow-hidden">
                <img
                  ref={(el) => {
                    photos.current[i] = el;
                  }}
                  src={src}
                  alt={`${alt}, photo ${i + 1} of ${images.length}`}
                  loading={Math.abs(i - start) <= 1 ? 'eager' : 'lazy'}
                  decoding="async"
                  draggable={false}
                  className="size-full object-contain will-change-transform"
                />
              </div>
            ))}
          </div>
          {/* Dead-center veil + plaque over the photo stage only; pointer-events-none preserves pinch-zoom, pan, and swipe. */}
        </div>

        {images.length > 1 ? (
          <div className="flex shrink-0 overflow-x-auto px-3 py-3 no-scrollbar">
            <div className="mx-auto flex gap-2">
              {images.map((src, i) => (
                <button
                  key={src}
                  type="button"
                  aria-label={`Show photo ${i + 1}`}
                  aria-current={i === index ? 'true' : undefined}
                  onClick={() => go(i)}
                  className={cn(
                    'press-sm size-14 shrink-0 overflow-hidden rounded-field border-2 transition-opacity focus-visible:outline-on-scrim',
                    i === index ? 'border-on-scrim opacity-100' : 'border-transparent opacity-60 hover:opacity-100',
                  )}
                >
                  <img src={src} alt="" draggable={false} loading="lazy" className="size-full object-cover" />
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
      {overlay ? <div className="pointer-events-none absolute inset-0 z-20">{overlay}</div> : null}
    </dialog>
  );
}
