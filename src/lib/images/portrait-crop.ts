/*
 * The maths and the drawing behind the staff portrait cropper (`components/staff/portrait-cropper.tsx`).
 * Pure functions plus one canvas export, no React, so the geometry can be checked on its own.
 *
 * Model. The picture is shown by the browser the way the camera meant it (EXIF turn applied: `naturalWidth` / `naturalHeight`),
 * optionally turned by a further quarter-turn clockwise (`rotation`). The 4:5 frame is 600 x 750 "frame pixels", the size of the
 * exported file. A view is the zoom (1 = the picture just covers the frame, up to 3) and the picture pixel under the middle of
 * the frame, in the TURNED picture. Because every view is clamped, the picture always covers the frame: no blank edge at any
 * zoom or rotation, and the export never invents a pixel.
 */

export const PORTRAIT_W = 600;
export const PORTRAIT_H = 750; // 4:5, the printed CR80 card's portrait box and the 4:5 frames on screen
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 3;
/** Where a tall picture starts when it has room to move: the same upper-third bias the portrait frames use elsewhere. */
const START_BIAS_Y = 0.28;

export type Rotation = 0 | 90 | 180 | 270;
/** The picture's own size as the browser shows it (EXIF applied). */
export type Dims = { w: number; h: number };
/** `cx`, `cy`: the picture pixel (in the turned picture) at the middle of the frame. */
export type CropView = { zoom: number; cx: number; cy: number; rotation: Rotation };
/** A view kept as fractions of the turned picture, so it survives being stored and re-opened on the same file. */
export type PortraitFraming = { zoom: number; x: number; y: number; rotation: Rotation };

const clamp = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(Math.max(v, lo), hi));
const finite = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);

export const turnedSize = ({ w, h }: Dims, rotation: Rotation): Dims => (rotation % 180 ? { w: h, h: w } : { w, h });

/** Frame pixels per picture pixel when the picture just covers the frame (zoom 1). */
const coverScale = (rw: number, rh: number) => Math.max(PORTRAIT_W / rw, PORTRAIT_H / rh);

/** Frame pixels per picture pixel at this view. Above 1 the picture is enlarged to fill the frame, so it prints soft. */
export function scaleOf(view: CropView, dims: Dims): number {
  const r = turnedSize(dims, view.rotation);
  return coverScale(r.w, r.h) * view.zoom;
}

/** Keeps the zoom in range and the frame inside the picture. Always call it last. */
export function clampView(view: CropView, dims: Dims): CropView {
  const r = turnedSize(dims, view.rotation);
  const zoom = clamp(finite(view.zoom, 1), ZOOM_MIN, ZOOM_MAX);
  const s = coverScale(r.w, r.h) * zoom;
  const hx = PORTRAIT_W / (2 * s);
  const hy = PORTRAIT_H / (2 * s);
  return {
    rotation: view.rotation,
    zoom,
    cx: clamp(finite(view.cx, r.w / 2), hx, r.w - hx),
    cy: clamp(finite(view.cy, r.h / 2), hy, r.h - hy),
  };
}

/** Zoom 1, centred across, and (when the picture is taller than 4:5) the face area near the top. */
export function startView(dims: Dims, rotation: Rotation = 0): CropView {
  const r = turnedSize(dims, rotation);
  const hy = PORTRAIT_H / (2 * coverScale(r.w, r.h));
  return clampView({ zoom: 1, cx: r.w / 2, cy: hy + START_BIAS_Y * (r.h - 2 * hy), rotation }, dims);
}

/** Moves the picture by (dx, dy) frame pixels: the picture goes that way, so the frame's centre goes the other. */
export function panView(view: CropView, dims: Dims, dx: number, dy: number): CropView {
  const s = scaleOf(view, dims);
  return clampView({ ...view, cx: view.cx - dx / s, cy: view.cy - dy / s }, dims);
}

/** The picture pixel under a point of the frame (frame pixels from its top left). */
export function pictureAt(view: CropView, dims: Dims, fx: number, fy: number) {
  const s = scaleOf(view, dims);
  return { x: view.cx + (fx - PORTRAIT_W / 2) / s, y: view.cy + (fy - PORTRAIT_H / 2) / s };
}

/** Sets the zoom and keeps the picture pixel under (fx, fy) where it was, as a pinch or the wheel does. Default: the frame's middle. */
export function zoomView(view: CropView, dims: Dims, zoom: number, fx = PORTRAIT_W / 2, fy = PORTRAIT_H / 2): CropView {
  const under = pictureAt(view, dims, fx, fy);
  const next = clampView({ ...view, zoom }, dims);
  const s = scaleOf(next, dims);
  return clampView({ ...next, cx: under.x - (fx - PORTRAIT_W / 2) / s, cy: under.y - (fy - PORTRAIT_H / 2) / s }, dims);
}

/** A quarter-turn clockwise. The part of the picture in the middle of the frame stays there. */
export function rotateView(view: CropView, dims: Dims): CropView {
  const r = turnedSize(dims, view.rotation);
  const rotation = ((view.rotation + 90) % 360) as Rotation;
  // A point (x, y) of a W x H picture turned clockwise lands at (H - y, x).
  return clampView({ zoom: view.zoom, rotation, cx: r.h - view.cy, cy: view.cx }, dims);
}

export const framingOf = (view: CropView, dims: Dims): PortraitFraming => {
  const r = turnedSize(dims, view.rotation);
  return { zoom: view.zoom, x: view.cx / r.w, y: view.cy / r.h, rotation: view.rotation };
};

export function viewFrom(framing: PortraitFraming | undefined, dims: Dims): CropView {
  if (!framing) return startView(dims);
  const rotation = ([0, 90, 180, 270] as const).includes(framing.rotation) ? framing.rotation : 0;
  const r = turnedSize(dims, rotation);
  return clampView({ zoom: framing.zoom, cx: framing.x * r.w, cy: framing.y * r.h, rotation }, dims);
}

/** The part of the ORIGINAL (unturned) picture the frame shows, in its pixels, kept inside the picture. */
export function sourceRect(view: CropView, dims: Dims) {
  const { w, h } = dims;
  const s = scaleOf(view, dims);
  const hx = PORTRAIT_W / (2 * s);
  const hy = PORTRAIT_H / (2 * s);
  const x0 = view.cx - hx;
  const x1 = view.cx + hx;
  const y0 = view.cy - hy;
  const y1 = view.cy + hy;
  // Undo the turn: a quarter-turn clockwise sent (x, y) to (h - y, x), so the turned (X, Y) came from (Y, h - X), and so on.
  const [ax, bx, ay, by] =
    view.rotation === 90 ? [y0, y1, h - x1, h - x0] : view.rotation === 180 ? [w - x1, w - x0, h - y1, h - y0] : view.rotation === 270 ? [w - y1, w - y0, x0, x1] : [x0, x1, y0, y1];
  const sx = clamp(ax, 0, w);
  const sy = clamp(ay, 0, h);
  return { sx, sy, sw: clamp(bx, 0, w) - sx, sh: clamp(by, 0, h) - sy };
}

/** Exact quarter-turn matrices: cos / sin of 90 degrees are not exactly 0 and 1 in floating point, which would leave faint edges. */
const TURN: Record<Rotation, [number, number, number, number]> = { 0: [1, 0, 0, 1], 90: [0, 1, -1, 0], 180: [-1, 0, 0, -1], 270: [0, -1, 1, 0] };

/** Draws the framed part of the picture over the whole 600 x 750 canvas. Every pixel is covered by the picture. */
export function drawPortraitCrop(ctx: CanvasRenderingContext2D, source: CanvasImageSource, dims: Dims, view: CropView) {
  const v = clampView(view, dims);
  const { sx, sy, sw, sh } = sourceRect(v, dims);
  const turned = v.rotation % 180 !== 0;
  const dw = turned ? PORTRAIT_H : PORTRAIT_W;
  const dh = turned ? PORTRAIT_W : PORTRAIT_H;
  const [a, b, c, d] = TURN[v.rotation];
  ctx.save();
  ctx.setTransform(a, b, c, d, PORTRAIT_W / 2, PORTRAIT_H / 2);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();
}

/** The framed crop as a 600 x 750 JPEG (every browser can write one; `encodePortrait` then makes the WebP that is stored). */
export async function renderPortraitCrop(source: CanvasImageSource, dims: Dims, view: CropView, name = 'portrait'): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = PORTRAIT_W;
  canvas.height = PORTRAIT_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot crop pictures.');
  ctx.fillStyle = '#ffffff'; // a JPEG has no alpha; the picture covers every pixel, so this only guards the file format
  ctx.fillRect(0, 0, PORTRAIT_W, PORTRAIT_H);
  drawPortraitCrop(ctx, source, dims, view);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  if (!blob) throw new Error('The cropped photo could not be made.');
  return new File([blob], `${name.replace(/\.[^.]+$/, '') || 'portrait'}-crop.jpg`, { type: 'image/jpeg' });
}
