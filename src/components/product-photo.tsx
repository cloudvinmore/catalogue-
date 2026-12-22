'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactEventHandler } from 'react';
import { getPhotoFrameMode } from '@/lib/images/framing';
import { cn } from '@/lib/utils';

export type ProductPhotoProps = {
  src: string;
  alt: string;
  /**
   * Known container width / height ratio (e.g. `1` for square grid tiles).
   * Passing this skips ResizeObserver overhead on dense product grids.
   * Omit on fluid stages (such as the product detail page) so the live box ratio is measured.
   */
  frameAspect?: number;
  loading?: 'eager' | 'lazy';
  decoding?: 'async' | 'sync' | 'auto';
  fetchPriority?: 'high' | 'low' | 'auto';
  draggable?: boolean;
  /** Extra classes on the outer container span. */
  className?: string;
  /** Extra classes applied ONLY to the crisp foreground <img> (hover zoom, loupe zoom, etc.). */
  imgClassName?: string;
  /** Optional inline styles merged onto the crisp foreground <img> (e.g. slideshow levelling transform). */
  imgStyle?: CSSProperties;
  /** Optional callback fired once the foreground image has loaded dimensions (used by slideshow levelling). */
  onImageReady?: (img: HTMLImageElement) => void;
  onError?: ReactEventHandler<HTMLImageElement>;
};

const JOIN_MASK_X: CSSProperties = {
  WebkitMaskImage: 'linear-gradient(to right, transparent 0%, #000 3%, #000 97%, transparent 100%)',
  maskImage: 'linear-gradient(to right, transparent 0%, #000 3%, #000 97%, transparent 100%)',
};

const JOIN_MASK_Y: CSSProperties = {
  WebkitMaskImage: 'linear-gradient(to bottom, transparent 0%, #000 3%, #000 97%, transparent 100%)',
  maskImage: 'linear-gradient(to bottom, transparent 0%, #000 3%, #000 97%, transparent 100%)',
};

/**
 * Shared automatic framing component for product photography.
 *
 * - Default / matching shapes (within 3% of the frame): renders one crisp `object-contain` <img>
 *   with ZERO extra backdrop blur node or mask, so existing square tiles pay zero DOM/render cost
 *   and never flash on load.
 * - Odd shapes (> 3% mismatch, read from naturalWidth / naturalHeight on load): renders the whole
 *   photo centred over a softly blurred, enlarged copy of the same image with a gentle softened
 *   join along the exposed axis so furniture legs and backs are never cut and no blank bars show.
 * - Always keeps its internal layers below parent overlays (`z-10` out-of-stock veil, `z-20`
 *   watermarks, `Ref ·` trace marks, shortlist hearts, dots).
 */
export function ProductPhoto({
  src,
  alt,
  frameAspect,
  loading = 'lazy',
  decoding = 'async',
  fetchPriority,
  draggable,
  className,
  imgClassName,
  imgStyle,
  onImageReady,
  onError,
}: ProductPhotoProps) {
  const wrapRef = useRef<HTMLSpanElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  // Keyed by `src` so switching photos never flashes stale natural dimensions from the previous URL.
  const [natural, setNatural] = useState<{ src: string; w: number; h: number } | null>(null);
  const [measuredAspect, setMeasuredAspect] = useState<number | null>(null);
  const onImageReadyRef = useRef(onImageReady);
  onImageReadyRef.current = onImageReady;

  // Catch browser-cached or pre-hydration completed images that already fired load before React attached onLoad.
  useEffect(() => {
    const el = imgRef.current;
    if (!el || !el.complete || el.naturalWidth <= 0 || el.naturalHeight <= 0) return;
    setNatural((prev) =>
      prev && prev.src === src && prev.w === el.naturalWidth && prev.h === el.naturalHeight
        ? prev
        : { src, w: el.naturalWidth, h: el.naturalHeight },
    );
    onImageReadyRef.current?.(el);
  }, [src]);

  // Measure the live box only when the caller did not specify a fixed `frameAspect` (keeps dense grids observer-free).
  useEffect(() => {
    if (frameAspect !== undefined) return;
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        setMeasuredAspect(el.clientWidth / el.clientHeight);
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [frameAspect]);

  const activeNatural = natural && natural.src === src ? natural : null;
  const activeFrameAspect = frameAspect ?? measuredAspect;
  const framing =
    activeNatural && activeFrameAspect !== null && activeFrameAspect > 0
      ? getPhotoFrameMode(activeNatural.w, activeNatural.h, activeFrameAspect, 1)
      : null;
  const isSoft = framing?.mode === 'soft';
  const joinMask = isSoft ? (framing.exposeAxis === 'x' ? JOIN_MASK_X : framing.exposeAxis === 'y' ? JOIN_MASK_Y : undefined) : undefined;

  return (
    <span ref={wrapRef} className={cn('relative isolate block size-full overflow-hidden', className)}>
      {isSoft ? (
        <img
          src={src}
          alt=""
          aria-hidden="true"
          draggable={draggable}
          loading={loading}
          decoding={decoding}
          data-photo-backdrop="blur"
          className="pointer-events-none absolute inset-0 z-0 size-full scale-[1.18] object-cover opacity-60 blur-2xl saturate-[1.08] select-none"
        />
      ) : null}
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        draggable={draggable}
        loading={loading}
        decoding={decoding}
        fetchPriority={fetchPriority}
        style={joinMask && imgStyle ? { ...joinMask, ...imgStyle } : (imgStyle ?? joinMask)}
        onLoad={(e) => {
          const el = e.currentTarget;
          if (el.naturalWidth > 0 && el.naturalHeight > 0) {
            setNatural({ src, w: el.naturalWidth, h: el.naturalHeight });
          }
          onImageReadyRef.current?.(el);
        }}
        onError={onError}
        className={cn('relative z-[1] size-full object-contain object-center', imgClassName)}
      />
    </span>
  );
}
