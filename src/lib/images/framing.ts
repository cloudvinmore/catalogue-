/*
 * Pure automatic photo framing rules shared by ProductPhoto, HomeHero, BannerPreview,
 * the photo studio defaults, and (in Batch 3) the showroom slideshow.
 *
 * Zero React and zero required DOM globals, so Node unit checks (`scripts/check-framing.ts`)
 * run directly with `npx tsx`.
 */

/** Photos whose natural ratio differs from the frame by at most 3% render plain (no blur layer). */
export const ODD_SHAPE_TOLERANCE = 0.03;

/** Banners fill around the focal point only when at least 75% of the slide stays visible. */
export const BANNER_MIN_VISIBLE_SHARE = 0.75;

/** Large-view slideshow levelling target share of the frame (~84%) and strict zoom ceiling (1.2x). */
export const LEVEL_TARGET_SHARE = 0.84;
export const LEVEL_MAX_ZOOM = 1.2;

/** Small thumbnails below 80px stay plain centred crops with zero backdrop blur overhead. */
export const SMALL_THUMB_MAX_PX = 80;

const EPS = 1e-9;

const validPositive = (v: number) => Number.isFinite(v) && v > 0;
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
const round = (v: number, places: number) => {
  const k = 10 ** places;
  return Math.round(v * k) / k;
};

/** Small thumbnails (< 80px) use a plain centred object-cover crop with no blur backdrop. */
export function isSmallThumbnail(sizePx: number): boolean {
  return validPositive(sizePx) && sizePx < SMALL_THUMB_MAX_PX;
}

/**
 * Symmetric relative aspect mismatch between an image and its container:
 *   max(natRatio / frameRatio, frameRatio / natRatio) - 1
 *
 * Returns 0 when identical or when any input is invalid.
 * Example: 1030×1000 or 1000×1030 in a 1:1 frame → 0.03 (exact 3% boundary).
 */
export function aspectMismatchRatio(naturalW: number, naturalH: number, frameW: number, frameH: number): number {
  if (!validPositive(naturalW) || !validPositive(naturalH) || !validPositive(frameW) || !validPositive(frameH)) {
    return 0;
  }
  const nat = naturalW / naturalH;
  const frm = frameW / frameH;
  return Math.max(nat / frm, frm / nat) - 1;
}

/** True when the image's natural aspect ratio is strictly more than `tolerance` (default 3%) off the frame. */
export function isOddShape(
  naturalW: number,
  naturalH: number,
  frameW: number,
  frameH: number,
  tolerance = ODD_SHAPE_TOLERANCE,
): boolean {
  return aspectMismatchRatio(naturalW, naturalH, frameW, frameH) > tolerance + EPS;
}

export type PhotoFrameMode = {
  /** 'plain' = single crisp object-contain image (zero blur layer); 'soft' = whole image over blurred copy. */
  mode: 'plain' | 'soft';
  mismatch: number;
  /** Axis where empty space / blurred copy sits: 'x' = left & right bars, 'y' = top & bottom bars, null = plain. */
  exposeAxis: 'x' | 'y' | null;
};

/** Decides whether a photo renders plain or over a softened blurred backdrop in a given frame. */
export function getPhotoFrameMode(
  naturalW: number,
  naturalH: number,
  frameW: number,
  frameH: number,
  tolerance = ODD_SHAPE_TOLERANCE,
): PhotoFrameMode {
  if (!validPositive(naturalW) || !validPositive(naturalH) || !validPositive(frameW) || !validPositive(frameH)) {
    return { mode: 'plain', mismatch: 0, exposeAxis: null };
  }
  const mismatch = aspectMismatchRatio(naturalW, naturalH, frameW, frameH);
  if (mismatch <= tolerance + EPS) {
    return { mode: 'plain', mismatch, exposeAxis: null };
  }
  const nat = naturalW / naturalH;
  const frm = frameW / frameH;
  return { mode: 'soft', mismatch, exposeAxis: nat < frm ? 'x' : 'y' };
}

/**
 * Fraction of the image area that stays visible under CSS `object-fit: cover` inside a frame.
 * Shifting `object-position` moves which slice is kept, never the visible fraction (which is always min(nat/frm, frm/nat)).
 */
export function visibleShareOnCover(naturalW: number, naturalH: number, frameW: number, frameH: number): number {
  if (!validPositive(naturalW) || !validPositive(naturalH) || !validPositive(frameW) || !validPositive(frameH)) {
    return 0;
  }
  const nat = naturalW / naturalH;
  const frm = frameW / frameH;
  return Math.min(nat / frm, frm / nat);
}

export type BannerFraming = {
  mode: 'fill' | 'whole';
  showsWhole: boolean;
  visibleShare: number;
  objectPosition: string;
  /** Normalized [0, 1] visible slice of the slide around the focal point if filled with object-cover. */
  crop: { x0: number; y0: number; x1: number; y1: number };
};

/**
 * Shared 75% banner fill rule across every viewport width (phone, tablet, desktop, dealer, marketing, preview).
 * If `object-cover` around the saved focal point keeps at least 75% of the slide visible, fill cleanly;
 * otherwise show the whole slide over its softened blurred copy.
 */
export function bannerFraming(
  slide: { w: number; h: number; fx?: number; fy?: number },
  frameAspect: number,
  minVisible = BANNER_MIN_VISIBLE_SHARE,
): BannerFraming {
  const fx = Number.isFinite(slide.fx) ? clamp(slide.fx as number, 0, 100) : 50;
  const fy = Number.isFinite(slide.fy) ? clamp(slide.fy as number, 0, 100) : 50;
  const objectPosition = `${Math.round(fx)}% ${Math.round(fy)}%`;

  if (!validPositive(slide.w) || !validPositive(slide.h) || !validPositive(frameAspect)) {
    return { mode: 'whole', showsWhole: true, visibleShare: 0, objectPosition, crop: { x0: 0, y0: 0, x1: 1, y1: 1 } };
  }

  const visibleShare = visibleShareOnCover(slide.w, slide.h, frameAspect, 1);
  const showsWhole = visibleShare < minVisible - EPS;
  const nat = slide.w / slide.h;

  // CSS object-position shifts the overflowing axis by (overflow * pct), keeping the slice within [0, 1].
  let x0 = 0;
  let x1 = 1;
  let y0 = 0;
  let y1 = 1;
  if (nat > frameAspect) {
    const keepW = frameAspect / nat;
    x0 = (1 - keepW) * (fx / 100);
    x1 = x0 + keepW;
  } else if (nat < frameAspect) {
    const keepH = nat / frameAspect;
    y0 = (1 - keepH) * (fy / 100);
    y1 = y0 + keepH;
  }

  return {
    mode: showsWhole ? 'whole' : 'fill',
    showsWhole,
    visibleShare,
    objectPosition,
    crop: { x0, y0, x1, y1 },
  };
}

/** Convenience predicate for the 75% banner visibility rule. */
export function bannerShowsWhole(slide: { w: number; h: number }, frameAspect: number): boolean {
  return bannerFraming(slide, frameAspect).showsWhole;
}

export type LevellingOptions = {
  /** Target fraction of the frame's dominant dimension occupied by the subject (default ~0.84). */
  targetShare?: number;
  /** Maximum permitted zoom factor (strictly clamped to <= 1.2). */
  maxZoom?: number;
};

export type LevellingResult = {
  /** True only when all four edges are plain backdrop, the subject touches none, and a non-neutral adjustment is applied. */
  levelled: boolean;
  /** Uniform zoom factor in [1, 1.2]. Always 1 when not levelled. */
  scale: number;
  /** Horizontal translation as a fraction of frame width (translate BEFORE scale). 0 when not levelled. */
  offsetX: number;
  /** Vertical translation as a fraction of frame height (translate BEFORE scale). 0 when not levelled. */
  offsetY: number;
  /** Ready-to-apply CSS transform value ('none' when neutral). */
  transform: string;
  /** Detected subject bounding box in normalized [0, 1] coords (null when rejected or empty). */
  subjectBox: { x0: number; y0: number; x1: number; y1: number } | null;
};

const NEUTRAL_LEVELLING: LevellingResult = {
  levelled: false,
  scale: 1,
  offsetX: 0,
  offsetY: 0,
  transform: 'none',
  subjectBox: null,
};

const EDGE_MEAN_MAX_DIST = 18;
const EDGE_STD_MAX = 12;
const EDGE_OUTLIER_DIST = 28;
const EDGE_OUTLIER_MAX_SHARE = 0.01;
const OUTER_RING_TOUCH_DIST = 32;
const SUBJECT_DIFF_DIST = 24;
const MIN_SUBJECT_SPAN = 0.15;

/** Format a levelling transform (`translate(...) scale(...)`) or 'none' when neutral. */
export function formatLevellingTransform(scale: number, offsetX: number, offsetY: number): string {
  if (scale <= 1.001 && Math.abs(offsetX) < 0.001 && Math.abs(offsetY) < 0.001) {
    return 'none';
  }
  const px = round(offsetX * 100, 2);
  const py = round(offsetY * 100, 2);
  const s = round(scale, 3);
  return `translate(${px}%, ${py}%) scale(${s})`;
}

/** Composite an RGBA pixel onto white so transparent studio PNG/WebP borders compare as plain white backdrop. */
function rgbOverWhite(rgba: Uint8ClampedArray, idx: number): [number, number, number] {
  const a = rgba[idx + 3] / 255;
  if (a >= 1) return [rgba[idx], rgba[idx + 1], rgba[idx + 2]];
  const inv = 1 - a;
  return [rgba[idx] * a + 255 * inv, rgba[idx + 1] * a + 255 * inv, rgba[idx + 2] * a + 255 * inv];
}

function rgbDist(r: number, g: number, b: number, br: number, bg: number, bb: number): number {
  const dr = r - br;
  const dg = g - bg;
  const db = b - bb;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Large-view slideshow levelling helper (NEVER run on grid tiles).
 *
 * Inspects an RGBA pixel buffer (typically a small <= 128px copy of a slide already in memory).
 * Only when all four edges are a uniform plain backdrop AND the subject touches none of them
 * does it compute a gentle zoom (targeting ~84% of frame, strictly capped at 1.2x) and safe
 * centring offset (clamped so image edges never pull inside the frame).
 * Otherwise returns the neutral 1x transform.
 */
export function computeSubjectLevelling(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  opts: LevellingOptions = {},
): LevellingResult {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 16) {
    return NEUTRAL_LEVELLING;
  }
  if (rgba.length < width * height * 4) {
    return NEUTRAL_LEVELLING;
  }

  const band = Math.max(1, Math.min(Math.round(Math.min(width, height) * 0.04), Math.floor(Math.min(width, height) / 6)));

  type EdgeStats = { sr: number; sg: number; sb: number; n: number; pixels: [number, number, number][] };
  const edges: [EdgeStats, EdgeStats, EdgeStats, EdgeStats] = [
    { sr: 0, sg: 0, sb: 0, n: 0, pixels: [] }, // top
    { sr: 0, sg: 0, sb: 0, n: 0, pixels: [] }, // bottom
    { sr: 0, sg: 0, sb: 0, n: 0, pixels: [] }, // left
    { sr: 0, sg: 0, sb: 0, n: 0, pixels: [] }, // right
  ];

  const pushEdge = (e: EdgeStats, r: number, g: number, b: number) => {
    e.sr += r;
    e.sg += g;
    e.sb += b;
    e.n++;
    e.pixels.push([r, g, b]);
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const top = y < band;
      const bottom = y >= height - band;
      const left = x < band;
      const right = x >= width - band;
      if (!top && !bottom && !left && !right) {
        x = Math.max(x, width - band - 1);
        continue;
      }
      const [r, g, b] = rgbOverWhite(rgba, (y * width + x) * 4);
      if (top) pushEdge(edges[0], r, g, b);
      if (bottom) pushEdge(edges[1], r, g, b);
      if (left) pushEdge(edges[2], r, g, b);
      if (right) pushEdge(edges[3], r, g, b);
    }
  }

  let totalR = 0;
  let totalG = 0;
  let totalB = 0;
  let totalN = 0;
  for (const e of edges) {
    totalR += e.sr;
    totalG += e.sg;
    totalB += e.sb;
    totalN += e.n;
  }
  if (!totalN) return NEUTRAL_LEVELLING;

  const bgR = totalR / totalN;
  const bgG = totalG / totalN;
  const bgB = totalB / totalN;

  // Verify every single edge individually: same colour, low texture variance, almost no outliers.
  for (const e of edges) {
    if (!e.n) return NEUTRAL_LEVELLING;
    const mr = e.sr / e.n;
    const mg = e.sg / e.n;
    const mb = e.sb / e.n;
    if (rgbDist(mr, mg, mb, bgR, bgG, bgB) > EDGE_MEAN_MAX_DIST) {
      return NEUTRAL_LEVELLING;
    }

    let sqSum = 0;
    let outliers = 0;
    for (const [r, g, b] of e.pixels) {
      const dr = r - mr;
      const dg = g - mg;
      const db = b - mb;
      sqSum += (dr * dr + dg * dg + db * db) / 3;
      if (rgbDist(r, g, b, bgR, bgG, bgB) > EDGE_OUTLIER_DIST) outliers++;
    }
    const std = Math.sqrt(sqSum / e.n);
    if (std > EDGE_STD_MAX || outliers / e.n > EDGE_OUTLIER_MAX_SHARE) {
      return NEUTRAL_LEVELLING;
    }
  }

  // Strict outermost 1px perimeter check: nothing belonging to the subject may touch an edge.
  for (let x = 0; x < width; x++) {
    const [tr, tg, tb] = rgbOverWhite(rgba, x * 4);
    if (rgbDist(tr, tg, tb, bgR, bgG, bgB) > OUTER_RING_TOUCH_DIST) return NEUTRAL_LEVELLING;
    const [br, bg, bb] = rgbOverWhite(rgba, ((height - 1) * width + x) * 4);
    if (rgbDist(br, bg, bb, bgR, bgG, bgB) > OUTER_RING_TOUCH_DIST) return NEUTRAL_LEVELLING;
  }
  for (let y = 1; y < height - 1; y++) {
    const [lr, lg, lb] = rgbOverWhite(rgba, y * width * 4);
    if (rgbDist(lr, lg, lb, bgR, bgG, bgB) > OUTER_RING_TOUCH_DIST) return NEUTRAL_LEVELLING;
    const [rr, rg, rb] = rgbOverWhite(rgba, (y * width + (width - 1)) * 4);
    if (rgbDist(rr, rg, rb, bgR, bgG, bgB) > OUTER_RING_TOUCH_DIST) return NEUTRAL_LEVELLING;
  }

  // Mark foreground pixels differing from backdrop; require >= 1 differing 8-neighbour to ignore stray specks.
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = rgbOverWhite(rgba, (y * width + x) * 4);
      if (rgbDist(r, g, b, bgR, bgG, bgB) > SUBJECT_DIFF_DIST) mask[y * width + x] = 1;
    }
  }

  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (!mask[idx]) continue;
      let hasNeighbour = false;
      for (let dy = -1; dy <= 1 && !hasNeighbour; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx >= 0 && nx < width && mask[ny * width + nx]) {
            hasNeighbour = true;
            break;
          }
        }
      }
      if (!hasNeighbour) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  if (maxX < minX || maxY < minY) return NEUTRAL_LEVELLING;

  const minMargin = Math.max(2, Math.round(Math.min(width, height) * 0.02));
  if (minX < minMargin || minY < minMargin || width - 1 - maxX < minMargin || height - 1 - maxY < minMargin) {
    return NEUTRAL_LEVELLING;
  }

  const boxW = (maxX - minX + 1) / width;
  const boxH = (maxY - minY + 1) / height;
  const dominant = Math.max(boxW, boxH);
  if (dominant < MIN_SUBJECT_SPAN) return NEUTRAL_LEVELLING;

  const subjectBox = { x0: minX / width, y0: minY / height, x1: (maxX + 1) / width, y1: (maxY + 1) / height };
  const targetShare = clamp(opts.targetShare ?? LEVEL_TARGET_SHARE, 0.5, 0.96);
  const maxZoom = clamp(opts.maxZoom ?? LEVEL_MAX_ZOOM, 1, LEVEL_MAX_ZOOM);

  const desiredScale = dominant < targetShare ? targetShare / dominant : 1;
  const scale = round(clamp(desiredScale, 1, maxZoom), 3);

  // Clamp translation to ±(scale - 1)/2 so the scaled photo never pulls away from any frame border.
  const cx = (subjectBox.x0 + subjectBox.x1) / 2 - 0.5;
  const cy = (subjectBox.y0 + subjectBox.y1) / 2 - 0.5;
  const maxShift = (scale - 1) / 2;
  const offsetX = round(clamp(-cx * scale, -maxShift, maxShift), 4);
  const offsetY = round(clamp(-cy * scale, -maxShift, maxShift), 4);
  const transform = formatLevellingTransform(scale, offsetX, offsetY);

  if (transform === 'none') {
    return { levelled: false, scale: 1, offsetX: 0, offsetY: 0, transform: 'none', subjectBox };
  }

  return { levelled: true, scale, offsetX, offsetY, transform, subjectBox };
}

/**
 * Convenience wrapper to inspect a 2D canvas (or compatible canvas-like object) for slideshow levelling.
 * Never throws on tainted cross-origin canvases — safely returns the neutral 1x transform.
 */
export function inspectCanvasLevelling(
  canvas: { width: number; height: number; getContext: (id: '2d', opts?: { willReadFrequently?: boolean }) => { getImageData: (x: number, y: number, w: number, h: number) => { data: Uint8ClampedArray } } | null },
  opts: LevellingOptions = {},
): LevellingResult {
  try {
    if (!canvas.width || !canvas.height) return NEUTRAL_LEVELLING;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return NEUTRAL_LEVELLING;
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return computeSubjectLevelling(data, canvas.width, canvas.height, opts);
  } catch {
    return NEUTRAL_LEVELLING;
  }
}
