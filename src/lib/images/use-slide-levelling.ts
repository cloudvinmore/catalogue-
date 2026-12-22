'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { formatLevellingTransform, inspectCanvasLevelling } from '@/lib/images/framing';

const SAMPLE_MAX_PX = 96;

/**
 * Large-view slideshow levelling ONLY (never run on grid tiles).
 *
 * Draws the already-loaded foreground <img> onto a tiny <= 96px offscreen canvas so zero extra
 * downloads occur. Uses `inspectCanvasLevelling` and `formatLevellingTransform` from
 * `src/lib/images/framing.ts`, which zoom gently (<= 1.2x) ONLY when all four edges are a
 * plain backdrop and the subject touches none; room scenes, textured backdrops, and tainted
 * cross-origin canvases safely return `'none'`.
 */
export function useSlideLevelling(src: string) {
  const cacheRef = useRef(new Map<string, string>());
  const activeSrcRef = useRef(src);
  activeSrcRef.current = src;
  const [transform, setTransform] = useState<string>('none');

  useEffect(() => {
    setTransform(cacheRef.current.get(src) ?? 'none');
  }, [src]);

  const inspectImage = useCallback(
    (img: HTMLImageElement | null) => {
      if (!img || !img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) return;
      const cacheKey = src;
      const cached = cacheRef.current.get(cacheKey);
      if (cached !== undefined) {
        if (activeSrcRef.current === cacheKey) setTransform(cached);
        return;
      }

      try {
        const scale = Math.min(1, SAMPLE_MAX_PX / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(16, Math.round(img.naturalWidth * scale));
        const h = Math.max(16, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, w, h);
        const result = inspectCanvasLevelling(canvas);
        const nextTransform = result.levelled
          ? formatLevellingTransform(result.scale, result.offsetX, result.offsetY)
          : 'none';
        cacheRef.current.set(cacheKey, nextTransform);
        if (activeSrcRef.current === cacheKey) setTransform(nextTransform);
      } catch {
        cacheRef.current.set(cacheKey, 'none');
        if (activeSrcRef.current === cacheKey) setTransform('none');
      }
    },
    [src],
  );

  return { transform, inspectImage };
}
