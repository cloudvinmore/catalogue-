/*
 * Pure math for Room Camera Studio (064+): bounding-box auto-normalization, strict viewport clamping,
 * pinch-gesture jump protection, precision nudging, and pixel-accurate object-cover crop rectangles.
 *
 * Pure module: zero DOM, React, or Three.js runtime imports so scripts/check-ar-studio.ts can verify every invariant directly.
 */

export const STUDIO_CAMERA_FOV_DEG = 46;
export const STUDIO_CAMERA_DISTANCE = 4.2;

export const MIN_SCALE = 0.3;
export const MAX_SCALE = 2.2;
export const DEFAULT_SCALE = 1.0;

export const MIN_TILT_DEG = -20;
export const MAX_TILT_DEG = 35;
export const DEFAULT_TILT_DEG = 10;

export const MIN_BRIGHTNESS = 0.65;
export const MAX_BRIGHTNESS = 1.45;
export const DEFAULT_BRIGHTNESS = 1.0;

export const MIN_SHADOW = 0;
export const MAX_SHADOW = 1;
export const DEFAULT_SHADOW = 0.65;

/** Safe normalized offset bounds from screen center (fractions of visible frustum width / height). */
export const MAX_OFFSET_X = 0.36;
export const MAX_OFFSET_Y = 0.32;

/** Optical floor baseline offset as a share of visible frustum height so furniture sits grounded in the lower-middle of the room. */
export const FLOOR_ANCHOR_Y_FRACTION = -0.22;

/** Target height share of viewport (45%–52% band) when auto-framing any .glb on load. */
export const AUTO_FIT_HEIGHT_SHARE = 0.48;
/** Maximum horizontal footprint share so wide sofas never clip on narrow 375px portrait phones. */
export const AUTO_FIT_WIDTH_SHARE = 0.68;

export type Vec3Like = { x: number; y: number; z: number };
export type Bounds3Like = { min: Vec3Like; max: Vec3Like };

export type NormalizedModelFit = {
  /** Uniform scale multiplier applied to the raw .glb scene so it renders cleanly at ~45–52% viewport height. */
  baseScale: number;
  /** Local translation applied inside the scaled group to center X/Z and place the lowest leg at Y = 0. */
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  /** Resulting normalized dimensions in Three.js world units. */
  width: number;
  height: number;
  depth: number;
  /** Horizontal footprint radius for grounding shadow sizing. */
  footprintRadius: number;
};

export type RoomTransform = {
  /** Normalized horizontal offset from viewport center in [-MAX_OFFSET_X, +MAX_OFFSET_X]. */
  x: number;
  /** Normalized vertical offset from default floor anchor in [-MAX_OFFSET_Y, +MAX_OFFSET_Y] (+ is up). */
  y: number;
  /** User scale multiplier in [MIN_SCALE, MAX_SCALE]. */
  scale: number;
  /** Horizontal yaw in [0, 360). */
  rotationDeg: number;
  /** Forward/backward floor perspective tilt in [MIN_TILT_DEG, MAX_TILT_DEG]. */
  tiltDeg: number;
  /** Exposure multiplier in [MIN_BRIGHTNESS, MAX_BRIGHTNESS]. */
  brightness: number;
  /** Contact + directional floor shadow opacity multiplier in [MIN_SHADOW, MAX_SHADOW]. */
  shadow: number;
};

export type MoveDirection = 'left' | 'right' | 'up' | 'down';

export type ObjectCoverCrop = {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
};

export function createDefaultRoomTransform(): RoomTransform {
  return {
    x: 0,
    y: 0,
    scale: DEFAULT_SCALE,
    rotationDeg: 0,
    tiltDeg: DEFAULT_TILT_DEG,
    brightness: DEFAULT_BRIGHTNESS,
    shadow: DEFAULT_SHADOW,
  };
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function clampScale(scale: number): number {
  const clamped = clampNumber(scale, MIN_SCALE, MAX_SCALE);
  return Math.round(clamped * 1000) / 1000;
}

export function wrapAngleDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const wrapped = ((deg % 360) + 360) % 360;
  // Avoid returning 360 due to floating-point rounding near 360
  return wrapped >= 359.9999 ? 0 : Math.round(wrapped * 10) / 10;
}

export function clampTiltDeg(deg: number): number {
  return Math.round(clampNumber(deg, MIN_TILT_DEG, MAX_TILT_DEG) * 10) / 10;
}

export function clampBrightness(brightness: number): number {
  return Math.round(clampNumber(brightness, MIN_BRIGHTNESS, MAX_BRIGHTNESS) * 1000) / 1000;
}

export function clampShadow(shadow: number): number {
  return Math.round(clampNumber(shadow, MIN_SHADOW, MAX_SHADOW) * 1000) / 1000;
}

/**
 * Safe normalized offset limits slightly tighten at extreme scales so even a 2.2x piece keeps its
 * center comfortably inside the viewport and can always be grabbed back with one thumb.
 */
export function safeOffsetLimits(scale: number): { maxX: number; maxY: number } {
  const s = clampScale(scale);
  const squeeze = s > 1 ? Math.min(0.1, (s - 1) * 0.08) : 0;
  return {
    maxX: Math.max(0.24, Math.round((MAX_OFFSET_X - squeeze) * 1000) / 1000),
    maxY: Math.max(0.22, Math.round((MAX_OFFSET_Y - squeeze) * 1000) / 1000),
  };
}

export function clampRoomPosition(x: number, y: number, scale: number): { x: number; y: number } {
  const { maxX, maxY } = safeOffsetLimits(scale);
  return {
    x: Math.round(clampNumber(x, -maxX, maxX) * 10000) / 10000,
    y: Math.round(clampNumber(y, -maxY, maxY) * 10000) / 10000,
  };
}

export function clampRoomTransform(transform: RoomTransform): RoomTransform {
  const scale = clampScale(transform.scale);
  const pos = clampRoomPosition(transform.x, transform.y, scale);
  return {
    x: pos.x,
    y: pos.y,
    scale,
    rotationDeg: wrapAngleDeg(transform.rotationDeg),
    tiltDeg: clampTiltDeg(transform.tiltDeg),
    brightness: clampBrightness(transform.brightness),
    shadow: clampShadow(transform.shadow),
  };
}

/** Visible world-space width and height at z = 0 for a PerspectiveCamera positioned along +Z. */
export function visibleFrustumAtOrigin(
  viewportWidth: number,
  viewportHeight: number,
  fovDeg = STUDIO_CAMERA_FOV_DEG,
  cameraDistance = STUDIO_CAMERA_DISTANCE,
): { width: number; height: number; aspect: number } {
  const safeW = Math.max(1, viewportWidth);
  const safeH = Math.max(1, viewportHeight);
  const aspect = safeW / safeH;
  const height = 2 * cameraDistance * Math.tan((fovDeg * Math.PI) / 360);
  return { width: height * aspect, height, aspect };
}

/**
 * Auto-normalizes ANY exported .glb (tiny 0.1 unit, real-world 1.0 m, or millimetre-scale 1000+ unit)
 * so it frames cleanly at ~48% of viewport height (and never wider than 68% of viewport width) with
 * its base resting cleanly at y = 0.
 */
export function computeNormalizedModelFit(
  bounds: Bounds3Like,
  viewportWidth: number,
  viewportHeight: number,
  options?: {
    fovDeg?: number;
    cameraDistance?: number;
    heightShare?: number;
    widthShare?: number;
  },
): NormalizedModelFit {
  const rawW = Math.max(0, bounds.max.x - bounds.min.x);
  const rawH = Math.max(0, bounds.max.y - bounds.min.y);
  const rawD = Math.max(0, bounds.max.z - bounds.min.z);
  const centerX = (bounds.min.x + bounds.max.x) / 2;
  const centerZ = (bounds.min.z + bounds.max.z) / 2;

  const frustum = visibleFrustumAtOrigin(
    viewportWidth,
    viewportHeight,
    options?.fovDeg ?? STUDIO_CAMERA_FOV_DEG,
    options?.cameraDistance ?? STUDIO_CAMERA_DISTANCE,
  );
  const heightShare = options?.heightShare ?? AUTO_FIT_HEIGHT_SHARE;
  const widthShare = options?.widthShare ?? AUTO_FIT_WIDTH_SHARE;

  const maxSpan = Math.max(rawW, rawH, rawD);
  if (!Number.isFinite(maxSpan) || maxSpan <= 1e-6) {
    return {
      baseScale: 1,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      width: 1,
      height: 1,
      depth: 1,
      footprintRadius: 0.6,
    };
  }

  const targetH = frustum.height * heightShare;
  const targetW = frustum.width * widthShare;
  const horizontalSpan = Math.max(rawW, rawD, 1e-6);
  const verticalSpan = Math.max(rawH, maxSpan * 0.25);

  const scaleForHeight = targetH / verticalSpan;
  const scaleForWidth = targetW / horizontalSpan;
  const baseScale = Math.min(scaleForHeight, scaleForWidth);

  const width = rawW * baseScale;
  const height = rawH * baseScale;
  const depth = rawD * baseScale;
  const footprintRadius = Math.max(0.2, Math.hypot(width, depth) * 0.5);

  return {
    baseScale,
    offsetX: -centerX,
    offsetY: -bounds.min.y,
    offsetZ: -centerZ,
    width,
    height,
    depth,
    footprintRadius,
  };
}

/** Converts normalized RoomTransform `(x, y)` into world coordinates `(worldX, worldY)` for the 3D rig. */
export function transformToWorldPosition(
  transform: Pick<RoomTransform, 'x' | 'y' | 'scale'>,
  viewportWidth: number,
  viewportHeight: number,
  fovDeg = STUDIO_CAMERA_FOV_DEG,
  cameraDistance = STUDIO_CAMERA_DISTANCE,
): { worldX: number; worldY: number } {
  const clamped = clampRoomPosition(transform.x, transform.y, transform.scale);
  const frustum = visibleFrustumAtOrigin(viewportWidth, viewportHeight, fovDeg, cameraDistance);
  return {
    worldX: clamped.x * frustum.width,
    worldY: (FLOOR_ANCHOR_Y_FRACTION + clamped.y) * frustum.height,
  };
}

/** Applies a screen-pixel drag delta to a RoomTransform, returning strictly clamped coordinates. */
export function applyScreenDrag(
  transform: RoomTransform,
  deltaPxX: number,
  deltaPxY: number,
  viewportWidth: number,
  viewportHeight: number,
): RoomTransform {
  const safeW = Math.max(1, viewportWidth);
  const safeH = Math.max(1, viewportHeight);
  const nextPos = clampRoomPosition(
    transform.x + deltaPxX / safeW,
    transform.y - deltaPxY / safeH,
    transform.scale,
  );
  return { ...transform, x: nextPos.x, y: nextPos.y };
}

/**
 * Jump-protected pinch update: computes next scale and midpoint translation from the initial pinch anchor
 * snapshot, so starting or ending a 2-finger pinch never teleports the furniture.
 */
export function applyPinchAnchor(
  anchor: {
    startDistance: number;
    startScale: number;
    startMidX: number;
    startMidY: number;
    startX: number;
    startY: number;
  },
  currentDistance: number,
  currentMidX: number,
  currentMidY: number,
  viewportWidth: number,
  viewportHeight: number,
  base: RoomTransform,
): RoomTransform {
  const safeStartDist = Math.max(12, anchor.startDistance);
  const ratio = Math.max(0.1, currentDistance / safeStartDist);
  const nextScale = clampScale(anchor.startScale * ratio);
  const safeW = Math.max(1, viewportWidth);
  const safeH = Math.max(1, viewportHeight);
  const nextPos = clampRoomPosition(
    anchor.startX + (currentMidX - anchor.startMidX) / safeW,
    anchor.startY - (currentMidY - anchor.startMidY) / safeH,
    nextScale,
  );
  return {
    ...base,
    scale: nextScale,
    x: nextPos.x,
    y: nextPos.y,
  };
}

/** Precision 4-way nudge (used by Edit Drawer D-pad single tap and press-and-hold glide). */
export function nudgeRoomPosition(
  transform: RoomTransform,
  direction: MoveDirection,
  step = 0.025,
): RoomTransform {
  const dx = direction === 'right' ? step : direction === 'left' ? -step : 0;
  const dy = direction === 'up' ? step : direction === 'down' ? -step : 0;
  const nextPos = clampRoomPosition(transform.x + dx, transform.y + dy, transform.scale);
  return { ...transform, x: nextPos.x, y: nextPos.y };
}

/** Fine-step scale helper (`-` / `+` buttons). */
export function stepRoomScale(scale: number, delta: number): number {
  return clampScale(Math.round((scale + delta) * 100) / 100);
}

/**
 * Computes the exact source crop rectangle matching CSS `object-fit: cover; object-position: 50% 50%`.
 * Guarantees zero stretching or aspect distortion when compositing a live `<video>` stream onto a
 * portrait phone, tablet, or landscape desktop canvas.
 */
export function computeObjectCoverCrop(
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
): ObjectCoverCrop {
  const srcW = Math.max(1, sourceWidth);
  const srcH = Math.max(1, sourceHeight);
  const dstW = Math.max(1, targetWidth);
  const dstH = Math.max(1, targetHeight);

  const srcAspect = srcW / srcH;
  const dstAspect = dstW / dstH;

  let sx = 0;
  let sy = 0;
  let sw = srcW;
  let sh = srcH;

  if (srcAspect > dstAspect) {
    // Source is wider than target: crop left & right evenly
    sw = srcH * dstAspect;
    sx = (srcW - sw) / 2;
  } else if (srcAspect < dstAspect) {
    // Source is taller than target: crop top & bottom evenly
    sh = srcW / dstAspect;
    sy = (srcH - sh) / 2;
  }

  return { sx, sy, sw, sh, dx: 0, dy: 0, dw: dstW, dh: dstH };
}

/** Computes crisp HD output pixel dimensions matching the live viewport aspect ratio (capped at `maxEdge`). */
export function computeCaptureDimensions(
  viewportWidth: number,
  viewportHeight: number,
  devicePixelRatio = 2,
  maxEdge = 1920,
): { width: number; height: number } {
  const vw = Math.max(1, viewportWidth);
  const vh = Math.max(1, viewportHeight);
  const dpr = clampNumber(devicePixelRatio, 1, 3);
  const desiredW = vw * dpr;
  const desiredH = vh * dpr;
  const longest = Math.max(desiredW, desiredH);
  // Upscale modestly on small viewports (at least 1200px long edge) while capping at maxEdge for mobile memory safety.
  const targetLongest = clampNumber(longest, Math.min(1200, maxEdge), maxEdge);
  const factor = targetLongest / longest;
  return {
    width: Math.max(2, Math.round(desiredW * factor)),
    height: Math.max(2, Math.round(desiredH * factor)),
  };
}
