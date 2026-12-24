'use client';

import { loadError } from '@/lib/net-action';

type Compressor = (typeof import('browser-image-compression'))['default'];

let compressor: Promise<Compressor> | undefined;

/** The compressor library, fetched the first time a photo is picked and never with a page. A failed fetch can be tried again. */
export function loadCompressor(): Promise<Compressor> {
  compressor ??= import('browser-image-compression').then(
    (m) => m.default,
    (e: unknown) => {
      compressor = undefined;
      throw loadError(e);
    },
  );
  return compressor;
}

const MAX_DIMENSION = 1200;
const TARGET_MB = 0.14; // ~140 KB

/**
 * Resize to ≤1200px and encode as WebP (~100–150 KB) in the browser.
 * Optionally stamps a subtle bottom-right watermark such as "VESLA · WL-DC-101".
 * `maxDimension` / `targetMB` raise the limits for wide images: Home hero banners use 2400 px and 0.6 MB (default: product photos).
 */
export async function compressToWebp(
  file: File | Blob,
  opts: { watermark?: string | null; maxDimension?: number; targetMB?: number } = {},
): Promise<Blob> {
  const maxDimension = opts.maxDimension ?? MAX_DIMENSION;
  const targetMB = opts.targetMB ?? TARGET_MB;
  const imageCompression = await loadCompressor();
  const input = file instanceof File ? file : new File([file], 'image', { type: file.type });
  let out: Blob = await imageCompression(input, {
    maxWidthOrHeight: maxDimension,
    maxSizeMB: targetMB,
    fileType: 'image/webp',
    initialQuality: 0.82,
    useWebWorker: false, // its worker would load a script from a public CDN: blocked by the CSP, and a supply-chain risk
  });

  if (opts.watermark) {
    out = await stampWatermark(out, opts.watermark);
    if (out.size > targetMB * 1024 * 1024 * 1.15) {
      out = await imageCompression(new File([out], 'image.webp', { type: 'image/webp' }), {
        maxWidthOrHeight: maxDimension,
        maxSizeMB: targetMB,
        fileType: 'image/webp',
        useWebWorker: false,
      });
    }
  }
  return out;
}

async function stampWatermark(blob: Blob, text: string): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return blob;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  const size = Math.max(12, Math.round(canvas.width * 0.026));
  const pad = Math.round(size * 0.9);
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = Math.round(size / 3);
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.fillText(text, canvas.width - pad, canvas.height - pad);

  return new Promise((resolve) => canvas.toBlob((b) => resolve(b ?? blob), 'image/webp', 0.82));
}

const COMPLAINT_LONG_EDGE = 1080;
const COMPLAINT_QUALITY = 0.74;
const COMPLAINT_MAX_BYTES = 900 * 1024; // the bucket limit is 1 MB

/**
 * Fast path for complaint evidence: one decode, one draw, one WebP encode (no watermark, it is not catalogue media).
 * Falls back to `compressToWebp` when the browser cannot decode the file (some HEIC), encodes something other than
 * WebP (Safari before 17 writes PNG) or the result is too big for the bucket.
 */
export async function compressComplaintPhoto(file: File): Promise<Blob> {
  try {
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      bitmap = await createImageBitmap(file);
    }
    try {
      const scale = Math.min(1, COMPLAINT_LONG_EDGE / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      let blob: Blob | null = null;
      if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(w, h);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(bitmap, 0, 0, w, h);
          blob = await canvas.convertToBlob({ type: 'image/webp', quality: COMPLAINT_QUALITY });
        }
      } else {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(bitmap, 0, 0, w, h);
          blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', COMPLAINT_QUALITY));
        }
      }
      if (blob && blob.type === 'image/webp' && blob.size <= COMPLAINT_MAX_BYTES) return blob;
    } finally {
      bitmap.close();
    }
  } catch {
    // fall through to the slower, wider-compatible path
  }
  return compressToWebp(file, { maxDimension: COMPLAINT_LONG_EDGE, targetMB: 0.25 });
}
