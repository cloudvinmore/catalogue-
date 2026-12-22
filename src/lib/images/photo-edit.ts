/*
 * The maths and the drawing behind the photo studio (`components/products/product-photo-editor.tsx`): product photos and,
 * since 2026-12-21, Home banners (the `banner` and `cinema` frames).
 * Pure functions plus one canvas drawer, no React, so the geometry can be checked on its own (`scripts/check-photo-edit.ts`).
 *
 * Model. The picture is shown the way the camera meant it (EXIF turn already applied: the browser decodes `naturalWidth` x
 * `naturalHeight` upright). The frame is the catalogue tile: 1200 x 1200 (square) or 1080 x 1350 (4:5), in "frame pixels", the size
 * of the exported file. One affine matrix places the picture in the frame:
 *
 *   frame = translate(F/2 + offset) . rotate(straighten) . scale(s * flipX, s * flipY) . rotate(quarter) . translate(-w/2, -h/2)
 *
 * so a flip is always a flip of what you SEE (after the quarter turn), and "straighten" turns the picture about its own centre.
 * `Fill` picks the smallest `s` that covers the frame and clamps the offset so that all four frame corners stay inside the
 * picture: there is never a blank or transparent edge, at any turn, zoom or straighten. `Fit` picks the `s` that puts the whole
 * (turned) picture inside the frame with an inset, over a backdrop. The offset is clamped by the same rule the matrix implies,
 * and `editMatrix` is the one place both the screen and the export read, so what is on screen is what is exported.
 */
import { isOddShape } from './framing';

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 3;
export const STRAIGHTEN_MAX = 15;
export const INSET_MAX = 0.12;
export const BRIGHTNESS = { min: 75, max: 130 } as const;
export const CONTRAST = { min: 75, max: 135 } as const;
export const SATURATION = { min: 60, max: 140 } as const;

/** Product frames (`square`, `portrait`) and Home banner frames (`banner` 16:9, `cinema` = the 1440 x 900 desktop stage, 1344:594). */
export type Aspect = 'square' | 'portrait' | 'banner' | 'cinema';
export type FitMode = 'fill' | 'fit';
export type BackdropKind = 'white' | 'stone' | 'edge';
export type Quarter = 0 | 90 | 180 | 270;
/** The picture's own size as the browser shows it (EXIF applied). */
export type Dims = { w: number; h: number };

export const FRAMES: Record<Aspect, { w: number; h: number; label: string }> = {
  square: { w: 1200, h: 1200, label: '1:1' },
  portrait: { w: 1080, h: 1350, label: '4:5' },
  // HERO_RECOMMENDED (2400 x 1350), and the desktop hero stage's own shape at the same width.
  banner: { w: 2400, h: 1350, label: '16:9' },
  cinema: { w: 2400, h: 1061, label: 'Cinema' },
};

/** The frames used for Home banners (the studio offers these instead of the product ones). */
export const BANNER_ASPECTS = ['banner', 'cinema'] as const satisfies readonly Aspect[];
export const PRODUCT_ASPECTS = ['square', 'portrait'] as const satisfies readonly Aspect[];
export const isBannerAspect = (a: Aspect) => a === 'banner' || a === 'cinema';

export const BACKDROP_HEX = { white: '#FFFFFF', stone: '#F4F1EB' } as const;

export type PhotoEdit = {
  aspect: Aspect;
  mode: FitMode;
  backdrop: BackdropKind;
  quarter: Quarter;
  /** Degrees, -15 to +15. */
  straighten: number;
  flipH: boolean;
  flipV: boolean;
  /** 1 = the picture just covers (Fill) or just fits (Fit) the frame. */
  zoom: number;
  /** Fit mode only: empty margin around the picture, as a share of the frame (0 to 0.12). */
  inset: number;
  /** Where the picture's centre sits relative to the frame's centre, in frame pixels. */
  ox: number;
  oy: number;
  /** Percent; 100 leaves the picture as it is. */
  brightness: number;
  contrast: number;
  saturation: number;
};

export const DEFAULT_INSET = 0.06;

export function defaultEdit(aspect: Aspect = 'square'): PhotoEdit {
  return { aspect, mode: 'fill', backdrop: 'white', quarter: 0, straighten: 0, flipH: false, flipV: false, zoom: 1, inset: DEFAULT_INSET, ox: 0, oy: 0, brightness: 100, contrast: 100, saturation: 100 };
}

/**
 * Starting edit when the photo studio opens on a loaded picture.
 * Square product photos (within the 3% threshold) open on Fill as before; any non-square photo
 * opens on Fit with Auto edge so accepting the default never cuts off furniture legs or backs.
 * Banner frames keep their Fill default around the focal point.
 */
export function initialEditForPhoto(dims: Dims, aspect: Aspect = 'square'): PhotoEdit {
  const base = defaultEdit(aspect);
  if (isBannerAspect(aspect)) return clampEdit(base, dims);
  const f = FRAMES[aspect];
  if (!isOddShape(dims.w, dims.h, f.w, f.h)) return clampEdit(base, dims);
  return clampEdit({ ...base, mode: 'fit', backdrop: 'edge' }, dims);
}

/** The gentle "balanced" preset of the Adjust tab. */
export const AUTO_ENHANCE = { brightness: 105, contrast: 108, saturation: 105 } as const;

const clamp = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(Math.max(v, lo), hi));
const finite = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);
const rad = (deg: number) => (deg * Math.PI) / 180;

export const turnedSize = ({ w, h }: Dims, quarter: Quarter): Dims => (quarter % 180 ? { w: h, h: w } : { w, h });

/** Width and height of the box around a w x h rectangle turned by `deg`. */
function turnedBounds(w: number, h: number, deg: number) {
  const c = Math.abs(Math.cos(rad(deg)));
  const s = Math.abs(Math.sin(rad(deg)));
  return { w: w * c + h * s, h: w * s + h * c };
}

/** Frame pixels per picture pixel at zoom 1. */
export function baseScale(edit: PhotoEdit, dims: Dims): number {
  const f = FRAMES[edit.aspect];
  const t = turnedSize(dims, edit.quarter);
  if (edit.mode === 'fit') {
    const b = turnedBounds(t.w, t.h, edit.straighten);
    const room = 1 - 2 * clamp(finite(edit.inset, DEFAULT_INSET), 0, INSET_MAX);
    return Math.min((f.w * room) / b.w, (f.h * room) / b.h);
  }
  // The frame (turned back by the straighten angle) must fit inside the picture: both its extents, whichever limits.
  const c = Math.abs(Math.cos(rad(edit.straighten)));
  const s = Math.abs(Math.sin(rad(edit.straighten)));
  return Math.max((f.w * c + f.h * s) / t.w, (f.w * s + f.h * c) / t.h);
}

export const scaleOf = (edit: PhotoEdit, dims: Dims) => baseScale(edit, dims) * edit.zoom;

const rot = (x: number, y: number, deg: number): [number, number] => {
  const c = Math.cos(rad(deg));
  const s = Math.sin(rad(deg));
  return [x * c - y * s, x * s + y * c];
};

/** Keeps every number in range and the picture where it must be (Fill: covering the frame; Fit: not drifting off it). Call it last. */
export function clampEdit(edit: PhotoEdit, dims: Dims): PhotoEdit {
  const next: PhotoEdit = {
    ...edit,
    zoom: clamp(finite(edit.zoom, 1), ZOOM_MIN, ZOOM_MAX),
    straighten: clamp(finite(edit.straighten, 0), -STRAIGHTEN_MAX, STRAIGHTEN_MAX),
    inset: clamp(finite(edit.inset, DEFAULT_INSET), 0, INSET_MAX),
    brightness: clamp(finite(edit.brightness, 100), BRIGHTNESS.min, BRIGHTNESS.max),
    contrast: clamp(finite(edit.contrast, 100), CONTRAST.min, CONTRAST.max),
    saturation: clamp(finite(edit.saturation, 100), SATURATION.min, SATURATION.max),
  };
  const f = FRAMES[next.aspect];
  const t = turnedSize(dims, next.quarter);
  const s = scaleOf(next, dims);
  const ox = finite(next.ox, 0);
  const oy = finite(next.oy, 0);
  if (next.mode === 'fit') {
    const b = turnedBounds(t.w, t.h, next.straighten);
    next.ox = clamp(ox, -Math.abs(f.w - b.w * s) / 2, Math.abs(f.w - b.w * s) / 2);
    next.oy = clamp(oy, -Math.abs(f.h - b.h * s) / 2, Math.abs(f.h - b.h * s) / 2);
    return next;
  }
  // Fill: the offset in the picture's own (turned) axes, u = turn(-straighten) . o / s, may not pass what is left over.
  const c = Math.abs(Math.cos(rad(next.straighten)));
  const sn = Math.abs(Math.sin(rad(next.straighten)));
  const ax = Math.max(0, t.w / 2 - (f.w * c + f.h * sn) / (2 * s));
  const ay = Math.max(0, t.h / 2 - (f.w * sn + f.h * c) / (2 * s));
  const [ux, uy] = rot(ox / s, oy / s, -next.straighten);
  const [px, py] = rot(clamp(ux, -ax, ax), clamp(uy, -ay, ay), next.straighten);
  next.ox = px * s;
  next.oy = py * s;
  return next;
}

/** Moves the picture by (dx, dy) frame pixels. */
export function panEdit(edit: PhotoEdit, dims: Dims, dx: number, dy: number): PhotoEdit {
  return clampEdit({ ...edit, ox: edit.ox + dx, oy: edit.oy + dy }, dims);
}

/** Sets the zoom and keeps the picture pixel under (fx, fy) where it was, as a pinch or the wheel does. Default: the frame's middle. */
export function zoomEdit(edit: PhotoEdit, dims: Dims, zoom: number, fx?: number, fy?: number): PhotoEdit {
  const f = FRAMES[edit.aspect];
  const px = (fx ?? f.w / 2) - f.w / 2;
  const py = (fy ?? f.h / 2) - f.h / 2;
  const before = scaleOf(edit, dims);
  const next = clampEdit({ ...edit, zoom }, dims);
  const k = scaleOf(next, dims) / before;
  return clampEdit({ ...next, ox: px - k * (px - edit.ox), oy: py - k * (py - edit.oy) }, dims);
}

/** Back to centre and zoom 1 for the current mode. */
export const centreEdit = (edit: PhotoEdit, dims: Dims): PhotoEdit => clampEdit({ ...edit, zoom: 1, ox: 0, oy: 0 }, dims);

/** A quarter turn left (-90) or right (+90); recentres, since the old offset belonged to the old orientation. */
export function turnEdit(edit: PhotoEdit, dims: Dims, by: 90 | -90): PhotoEdit {
  const quarter = ((((edit.quarter + by) % 360) + 360) % 360) as Quarter;
  return clampEdit({ ...edit, quarter, ox: 0, oy: 0 }, dims);
}

/** A new aspect or mode starts centred. */
export function reframeEdit(edit: PhotoEdit, dims: Dims, patch: Partial<Pick<PhotoEdit, 'aspect' | 'mode' | 'backdrop' | 'inset'>>): PhotoEdit {
  return clampEdit({ ...edit, ...patch, zoom: 1, ox: 0, oy: 0 }, dims);
}

export type Matrix = [number, number, number, number, number, number]; // a b c d e f, as CanvasRenderingContext2D.setTransform

const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const translate = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
const turn = (deg: number): Matrix => {
  const c = Math.cos(rad(deg));
  const s = Math.sin(rad(deg));
  return [c, s, -s, c, 0, 0];
};
const scale = (x: number, y: number): Matrix => [x, 0, 0, y, 0, 0];

/** Picture pixel -> frame pixel. */
export function editMatrix(edit: PhotoEdit, dims: Dims, frameW = FRAMES[edit.aspect].w, frameH = FRAMES[edit.aspect].h): Matrix {
  const s = scaleOf(edit, dims);
  let m = translate(frameW / 2 + edit.ox * (frameW / FRAMES[edit.aspect].w), frameH / 2 + edit.oy * (frameH / FRAMES[edit.aspect].h));
  const k = frameW / FRAMES[edit.aspect].w;
  m = mul(m, turn(edit.straighten));
  m = mul(m, scale(s * k * (edit.flipH ? -1 : 1), s * k * (edit.flipV ? -1 : 1)));
  m = mul(m, turn(edit.quarter));
  return mul(m, translate(-dims.w / 2, -dims.h / 2));
}

export function invert(m: Matrix): Matrix {
  const det = m[0] * m[3] - m[1] * m[2];
  const a = m[3] / det;
  const b = -m[1] / det;
  const c = -m[2] / det;
  const d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

export const applyMatrix = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** Which frame corners (frame pixels) land outside the picture. Fill mode must always answer 0; used by the checks. */
export function cornersOutside(edit: PhotoEdit, dims: Dims, eps = 1e-6): number {
  const f = FRAMES[edit.aspect];
  const inv = invert(editMatrix(edit, dims));
  let outside = 0;
  for (const [x, y] of [[0, 0], [f.w, 0], [0, f.h], [f.w, f.h]] as const) {
    const [px, py] = applyMatrix(inv, x, y);
    if (px < -eps || py < -eps || px > dims.w + eps || py > dims.h + eps) outside++;
  }
  return outside;
}

/**
 * The size of the exported file. Never more than about 1.25x the picture's own detail and never under half the frame, so a small
 * original is not blown up into a blur and a big one gets the full 1200 x 1200 / 1080 x 1350.
 */
export function exportSize(edit: PhotoEdit, dims: Dims): { w: number; h: number } {
  const f = FRAMES[edit.aspect];
  const k = clamp(1.25 / scaleOf(edit, dims), 0.5, 1);
  return { w: Math.round(f.w * k), h: Math.round(f.h * k) };
}

/** The ratio words used in "Original 16:9". */
const KNOWN_RATIOS: [number, number][] = [[1, 1], [4, 3], [3, 4], [3, 2], [2, 3], [16, 9], [9, 16], [5, 4], [4, 5], [21, 9], [9, 21], [2, 1], [1, 2]];
export function ratioLabel({ w, h }: Dims): string {
  const r = w / h;
  const hit = KNOWN_RATIOS.find(([a, b]) => Math.abs(a / b - r) / r < 0.04);
  return hit ? `${hit[0]}:${hit[1]}` : `${w}×${h}`;
}

/**
 * The quiet note for a picture whose shape needs framing, or null. Product frames: a picture not close to square (the original
 * rule). Banner frames: a picture not close to the banner frame's own shape.
 */
export function mismatchNote(dims: Dims, aspect: Aspect): string | null {
  const f = FRAMES[aspect];
  const r = isBannerAspect(aspect) ? dims.w / dims.h / (f.w / f.h) : dims.w / dims.h;
  if (r >= 0.85 && r <= 1.18) return null;
  return `Original ${ratioLabel(dims)} → Framed to ${f.label} for ${isBannerAspect(aspect) ? 'Home banner' : 'catalogue'}`;
}

/** CSS `filter` text for the three sliders, in the order the pixel fallback uses; '' when nothing is changed. */
export function filterCss(edit: Pick<PhotoEdit, 'brightness' | 'contrast' | 'saturation'>): string {
  const parts: string[] = [];
  if (edit.brightness !== 100) parts.push(`brightness(${edit.brightness / 100})`);
  if (edit.contrast !== 100) parts.push(`contrast(${edit.contrast / 100})`);
  if (edit.saturation !== 100) parts.push(`saturate(${edit.saturation / 100})`);
  return parts.join(' ');
}

export const hasAdjustments = (e: Pick<PhotoEdit, 'brightness' | 'contrast' | 'saturation'>) => e.brightness !== 100 || e.contrast !== 100 || e.saturation !== 100;

/** The same three adjustments on raw RGBA bytes (browsers without `CanvasRenderingContext2D.filter`, such as Safari). Matches CSS filters. */
export function adjustPixels(data: Uint8ClampedArray, e: Pick<PhotoEdit, 'brightness' | 'contrast' | 'saturation'>): void {
  const b = e.brightness / 100;
  const c = e.contrast / 100;
  const s = e.saturation / 100;
  for (let i = 0; i < data.length; i += 4) {
    let r = data[i] * b;
    let g = data[i + 1] * b;
    let bl = data[i + 2] * b;
    r = (r - 127.5) * c + 127.5;
    g = (g - 127.5) * c + 127.5;
    bl = (bl - 127.5) * c + 127.5;
    r = Math.min(255, Math.max(0, r));
    g = Math.min(255, Math.max(0, g));
    bl = Math.min(255, Math.max(0, bl));
    const lum = 0.213 * r + 0.715 * g + 0.072 * bl;
    data[i] = lum + (r - lum) * s;
    data[i + 1] = lum + (g - lum) * s;
    data[i + 2] = lum + (bl - lum) * s;
  }
}

/** The mean colour of the picture's outer ring (a band `band` of its shorter side thick), as #RRGGBB. `rgba` is a small copy of the picture. */
export function averageEdgeColour(rgba: Uint8ClampedArray, width: number, height: number, band = 0.04): string {
  const t = Math.max(1, Math.round(Math.min(width, height) * band));
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let y = 0; y < height; y++) {
    const rowEdge = y < t || y >= height - t;
    for (let x = 0; x < width; x++) {
      if (!rowEdge && x >= t && x < width - t) {
        x = Math.max(x, width - t - 1); // the middle of a row: jump to the right-hand band
        continue;
      }
      const i = (y * width + x) * 4;
      const a = rgba[i + 3] / 255;
      if (a === 0) continue;
      r += rgba[i] * a + 255 * (1 - a);
      g += rgba[i + 1] * a + 255 * (1 - a);
      b += rgba[i + 2] * a + 255 * (1 - a);
      n++;
    }
  }
  if (!n) return BACKDROP_HEX.white;
  const hex = (v: number) => Math.round(v / n).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`.toUpperCase();
}

export const backdropColour = (edit: Pick<PhotoEdit, 'backdrop' | 'mode'>, edge: string | null): string => {
  if (edit.mode === 'fill') return BACKDROP_HEX.white;
  if (edit.backdrop === 'stone') return BACKDROP_HEX.stone;
  if (edit.backdrop === 'edge' && edge) return edge;
  return BACKDROP_HEX.white;
};

export type DrawSource = CanvasImageSource;

let nativeFilter: boolean | undefined;
/** true where `ctx.filter` really filters (Chrome, Firefox, Edge); Safari ignores it, so adjustments run on the pixels there. */
function supportsCanvasFilter(): boolean {
  if (nativeFilter === undefined) {
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 1;
      const ctx = c.getContext('2d');
      if (!ctx) return (nativeFilter = false);
      ctx.fillStyle = '#fff';
      ctx.filter = 'invert(1)';
      ctx.fillRect(0, 0, 1, 1);
      nativeFilter = ctx.getImageData(0, 0, 1, 1).data[0] < 128;
    } catch {
      nativeFilter = false;
    }
  }
  return nativeFilter;
}

/**
 * Draws the edit into `canvas` at its current size (the frame scaled to fit). `source` may be a smaller copy of the picture: it is
 * stretched over `dims`, so the same edit looks the same from the preview copy and the full original.
 * `compare` draws the untouched original, fitted whole and uncropped, for "hold to compare".
 */
export function drawEdit(canvas: HTMLCanvasElement, source: DrawSource, dims: Dims, edit: PhotoEdit, edge: string | null, compare = false): void {
  const ctx = canvas.getContext('2d', { willReadFrequently: false });
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.filter = 'none';
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (compare) {
    const s = Math.min(canvas.width / dims.w, canvas.height / dims.h);
    ctx.fillStyle = '#1b1a18';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, (canvas.width - dims.w * s) / 2, (canvas.height - dims.h * s) / 2, dims.w * s, dims.h * s);
    return;
  }

  const css = filterCss(edit);
  const native = css !== '' && supportsCanvasFilter();
  if (native) ctx.filter = css;
  ctx.fillStyle = backdropColour(edit, edge);
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const m = editMatrix(edit, dims, canvas.width, canvas.height);
  ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
  ctx.drawImage(source, 0, 0, dims.w, dims.h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.filter = 'none';
  if (css !== '' && !native) {
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    adjustPixels(data.data, edit);
    ctx.putImageData(data, 0, 0);
  }
}

const sleepFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** The finished file: the frame drawn at export size, WebP at 0.88 (JPEG where the browser cannot write WebP). */
export async function renderPhotoEdit(source: DrawSource, dims: Dims, edit: PhotoEdit, edge: string | null, name: string): Promise<File> {
  const size = exportSize(edit, dims);
  const canvas = document.createElement('canvas');
  canvas.width = size.w;
  canvas.height = size.h;
  drawEdit(canvas, source, dims, edit, edge);
  await sleepFrame();
  let blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.88));
  if (!blob || blob.type !== 'image/webp') blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  canvas.width = canvas.height = 0; // hand the pixels back at once: phones are short of memory
  if (!blob) throw new Error('The photo could not be exported.');
  const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
  const base = name.replace(/\.[^.]+$/, '') || 'photo';
  return new File([blob], `${base}-edited.${ext}`, { type: blob.type });
}
