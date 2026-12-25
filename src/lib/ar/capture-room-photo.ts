/*
 * HD photo composite & gallery save engine for Room Camera Studio.
 *
 * - Draws the exact visible `object-cover` crop of the live `<video>` or frozen room canvas (zero stretching).
 * - Triggers an immediate Three.js render pass so the 3D overlay is never blank.
 * - Excludes all HUD chrome; optionally appends a clean luxury Showroom Card footer with ZERO pricing data.
 * - Preserves subtle RefTag parity ONLY when `refCode` is explicitly passed for marked priced views.
 */

import { computeCaptureDimensions, computeObjectCoverCrop } from '@/lib/ar/room-studio-math';

export type RoomPhotoStyle = 'clean' | 'card';

export type RoomPhotoProductMeta = {
  name: string;
  /** Omitted in Present mode so internal codes stay off customer-facing screens. */
  code?: string | null;
  dimensions?: string | null;
  brandLabel?: string | null;
  /** Passed ONLY for marked priced views (anti-leak parity). Never set for owner or price-free roles. */
  refCode?: string | null;
};

export type RoomBackdropSource =
  | { kind: 'video'; video: HTMLVideoElement }
  | { kind: 'frozen'; canvas: HTMLCanvasElement }
  | { kind: 'none' };

export type CapturedRoomPhoto = {
  file: File;
  blob: Blob;
  url: string;
  filename: string;
  width: number;
  height: number;
  style: RoomPhotoStyle;
};

export function buildRoomPhotoFilename(codeOrName: string): string {
  const slug = codeOrName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `indfurn-${slug || 'piece'}-room.jpg`;
}

/** Captures the currently visible `object-cover` live camera frame into a crisp offscreen canvas for Freeze Room mode. */
export function freezeVideoFrame(
  video: HTMLVideoElement,
  viewportWidth: number,
  viewportHeight: number,
): HTMLCanvasElement | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;
  const { width, height } = computeCaptureDimensions(viewportWidth, viewportHeight, window.devicePixelRatio || 2, 1920);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const crop = computeObjectCoverCrop(vw, vh, width, height);
  ctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, crop.dx, crop.dy, crop.dw, crop.dh);
  return canvas;
}

/** Draws a subtle Ref pill onto the exported canvas (marked priced views only). */
function drawRefPill(ctx: CanvasRenderingContext2D, refCode: string, width: number, topOffset: number): void {
  const scale = width / 1080;
  const fontSize = Math.max(18, Math.round(22 * scale));
  const padX = Math.round(18 * scale);
  const padY = Math.round(10 * scale);
  const margin = Math.round(28 * scale);
  const label = `Ref · ${refCode}`;

  ctx.save();
  ctx.font = `500 ${fontSize}px Figtree, system-ui, -apple-system, sans-serif`;
  const textW = ctx.measureText(label).width;
  const boxW = textW + padX * 2;
  const boxH = fontSize + padY * 2;
  const x = width - margin - boxW;
  const y = topOffset + margin;
  const r = Math.round(10 * scale);

  ctx.fillStyle = 'rgba(17, 18, 20, 0.58)';
  ctx.beginPath();
  ctx.roundRect(x, y, boxW, boxH, r);
  ctx.fill();

  ctx.strokeStyle = 'rgba(245, 245, 242, 0.22)';
  ctx.lineWidth = Math.max(1, scale);
  ctx.stroke();

  ctx.fillStyle = '#F5F5F2';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + padX, y + boxH / 2 + 1);
  ctx.restore();
}

/**
 * Draws the minimal luxury Showroom Card footer band over the bottom of the exported photo.
 * Strictly ZERO price, MRP, DP, discount, or currency text is ever drawn here.
 */
function drawShowroomCardFooter(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  product: RoomPhotoProductMeta,
): void {
  const unit = Math.min(width, height) / 1080;
  const padX = Math.round(44 * unit);
  const padY = Math.round(34 * unit);
  const bandH = Math.round(176 * unit);
  const bandY = height - bandH;

  ctx.save();
  // Soft warm alabaster showroom band with crisp hairline top edge
  ctx.fillStyle = 'rgba(244, 241, 235, 0.94)';
  ctx.fillRect(0, bandY, width, bandH);

  ctx.fillStyle = 'rgba(26, 23, 20, 0.14)';
  ctx.fillRect(0, bandY, width, Math.max(1, Math.round(1.5 * unit)));

  // Left: INDFURN wordmark + product name
  const markSize = Math.max(14, Math.round(20 * unit));
  ctx.font = `600 ${markSize}px Cinzel, Georgia, serif`;
  ctx.fillStyle = '#625B52';
  ctx.textBaseline = 'top';
  ctx.fillText('I N D F U R N', padX, bandY + padY);

  const titleSize = Math.max(22, Math.round(36 * unit));
  ctx.font = `500 ${titleSize}px Marcellus, Georgia, serif`;
  ctx.fillStyle = '#1A1714';
  const maxTitleW = width - padX * 2;
  const titleText = truncateCanvasText(ctx, product.name, maxTitleW);
  ctx.fillText(titleText, padX, bandY + padY + Math.round(34 * unit));

  // Bottom meta row: Brand, Product Code (if allowed), Dimensions — NEVER any price
  const metaParts: string[] = [];
  if (product.brandLabel) metaParts.push(product.brandLabel);
  if (product.code) metaParts.push(`Code ${product.code}`);
  if (product.dimensions) metaParts.push(product.dimensions);

  if (metaParts.length > 0) {
    const metaSize = Math.max(14, Math.round(21 * unit));
    ctx.font = `500 ${metaSize}px Figtree, system-ui, -apple-system, sans-serif`;
    ctx.fillStyle = '#3D3832';
    const metaText = truncateCanvasText(ctx, metaParts.join('  ·  '), maxTitleW);
    ctx.fillText(metaText, padX, bandY + padY + Math.round(84 * unit));
  }

  ctx.restore();
}

function truncateCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let end = text.length;
  while (end > 1 && ctx.measureText(`${text.slice(0, end)}…`).width > maxWidth) {
    end -= 1;
  }
  return `${text.slice(0, end)}…`;
}

/**
 * Composites the live/frozen room backdrop and transparent 3D WebGL canvas into a crisp HD JPEG File.
 */
export async function captureRoomPhoto(opts: {
  backdrop: RoomBackdropSource;
  renderWebGLFrame: () => HTMLCanvasElement | null;
  viewportWidth: number;
  viewportHeight: number;
  style: RoomPhotoStyle;
  product: RoomPhotoProductMeta;
  /** When true (Before / After compare holding empty room), skips drawing the 3D piece. */
  hideFurniture?: boolean;
}): Promise<CapturedRoomPhoto> {
  const { width, height } = computeCaptureDimensions(
    opts.viewportWidth,
    opts.viewportHeight,
    typeof window !== 'undefined' ? window.devicePixelRatio || 2 : 2,
    1920,
  );

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to prepare photo canvas.');

  // Neutral dark studio base so even if backdrop is unavailable, JPEG never shows artifacts
  ctx.fillStyle = '#111214';
  ctx.fillRect(0, 0, width, height);

  if (opts.backdrop.kind === 'video') {
    const { video } = opts.backdrop;
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      const crop = computeObjectCoverCrop(video.videoWidth, video.videoHeight, width, height);
      ctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, crop.dx, crop.dy, crop.dw, crop.dh);
    }
  } else if (opts.backdrop.kind === 'frozen') {
    const src = opts.backdrop.canvas;
    if (src.width > 0 && src.height > 0) {
      const crop = computeObjectCoverCrop(src.width, src.height, width, height);
      ctx.drawImage(src, crop.sx, crop.sy, crop.sw, crop.sh, crop.dx, crop.dy, crop.dw, crop.dh);
    }
  }

  if (!opts.hideFurniture) {
    const webglCanvas = opts.renderWebGLFrame();
    if (webglCanvas && webglCanvas.width > 0 && webglCanvas.height > 0) {
      ctx.drawImage(webglCanvas, 0, 0, webglCanvas.width, webglCanvas.height, 0, 0, width, height);
    }
  }

  if (opts.product.refCode) {
    drawRefPill(ctx, opts.product.refCode, width, 0);
  }

  if (opts.style === 'card') {
    drawShowroomCardFooter(ctx, width, height, opts.product);
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Could not encode room photo.'));
      },
      'image/jpeg',
      0.92,
    );
  });

  const filename = buildRoomPhotoFilename(opts.product.code || opts.product.name);
  const file = new File([blob], filename, { type: 'image/jpeg' });
  const url = URL.createObjectURL(blob);

  return { file, blob, url, filename, width, height, style: opts.style };
}

/** True when this browser supports sharing an image File directly to the OS Share Sheet (Save Image / WhatsApp). */
export function canShareRoomPhoto(file: File): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/** Opens the native Share Sheet with the photo file. Returns `'shared' | 'cancelled' | 'unsupported'`. */
export async function shareRoomPhoto(file: File, title: string): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (!canShareRoomPhoto(file)) return 'unsupported';
  try {
    await navigator.share({ files: [file], title });
    return 'shared';
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') return 'cancelled';
    throw err;
  }
}

/** 1-tap direct download to device Downloads / Gallery. */
export function downloadRoomPhoto(url: string, filename: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
