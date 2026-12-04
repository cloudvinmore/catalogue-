'use client';

import imageCompression from 'browser-image-compression';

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
