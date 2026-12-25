/**
 * Pure math & logic verification for Room Camera Studio (no database, no browser):
 *   npx tsx scripts/check-ar-studio.ts
 */
import {
  applyPinchAnchor,
  applyScreenDrag,
  clampBrightness,
  clampRoomPosition,
  clampRoomTransform,
  clampScale,
  clampShadow,
  clampTiltDeg,
  computeCaptureDimensions,
  computeNormalizedModelFit,
  computeObjectCoverCrop,
  createDefaultRoomTransform,
  MAX_BRIGHTNESS,
  MAX_SCALE,
  MAX_SHADOW,
  MAX_TILT_DEG,
  MIN_BRIGHTNESS,
  MIN_SCALE,
  MIN_SHADOW,
  MIN_TILT_DEG,
  nudgeRoomPosition,
  safeOffsetLimits,
  stepRoomScale,
  transformToWorldPosition,
  visibleFrustumAtOrigin,
  wrapAngleDeg,
} from '../src/lib/ar/room-studio-math';
import { buildRoomPhotoFilename } from '../src/lib/ar/capture-room-photo';

let count = 0;
let failed = 0;

function check(name: string, ok: boolean, detail?: string) {
  count += 1;
  if (!ok) {
    failed += 1;
    console.error(`  FAIL ${name}${detail ? ` (${detail})` : ''}`);
  }
}

function approx(a: number, b: number, eps = 1e-3): boolean {
  return Math.abs(a - b) <= eps;
}

// 1. Auto-normalization across tiny (0.1), normal (1.0), and oversized (100) .glb models
{
  const vw = 375;
  const vh = 812;
  const frustum = visibleFrustumAtOrigin(vw, vh);

  const tiny = computeNormalizedModelFit({ min: { x: -0.05, y: 0.02, z: -0.04 }, max: { x: 0.05, y: 0.12, z: 0.04 } }, vw, vh);
  const normal = computeNormalizedModelFit({ min: { x: -0.5, y: 0, z: -0.4 }, max: { x: 0.5, y: 1.0, z: 0.4 } }, vw, vh);
  const huge = computeNormalizedModelFit({ min: { x: -50, y: -10, z: -40 }, max: { x: 50, y: 90, z: 40 } }, vw, vh);

  check('tiny (0.1) model normalizes to identical height as normal (1.0)', approx(tiny.height, normal.height, 1e-4));
  check('oversized (100) model normalizes to identical height as normal (1.0)', approx(huge.height, normal.height, 1e-4));
  check('tiny model base offset seats lowest leg at y = 0', approx(tiny.offsetY, -0.02, 1e-6));
  check('huge model base offset seats lowest leg at y = 0', approx(huge.offsetY, 10, 1e-6));

  // Verify portrait sofa never overflows viewport width and desktop model lands in 45%–52% height band
  const desktopFit = computeNormalizedModelFit({ min: { x: -0.8, y: 0, z: -0.45 }, max: { x: 0.8, y: 0.9, z: 0.45 } }, 1280, 800);
  const desktopFrustum = visibleFrustumAtOrigin(1280, 800);
  const heightRatio = desktopFit.height / desktopFrustum.height;
  check('desktop model height falls inside 45%–52% viewport band', heightRatio >= 0.45 && heightRatio <= 0.52, `got ${(heightRatio * 100).toFixed(1)}%`);

  const wideSofaPortrait = computeNormalizedModelFit({ min: { x: -1.4, y: 0, z: -0.5 }, max: { x: 1.4, y: 0.8, z: 0.5 } }, vw, vh);
  check('wide sofa on 375x812 phone stays <= 68% of viewport width', wideSofaPortrait.width <= frustum.width * 0.6805);

  const emptyBox = computeNormalizedModelFit({ min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } }, vw, vh);
  check('degenerate zero-size box returns finite safe defaults', Number.isFinite(emptyBox.baseScale) && emptyBox.baseScale > 0);
}

// 2. Hard viewport clamping for position (x, y) and scale (0.30x – 2.20x)
{
  check('scale below minimum clamps to 0.30', clampScale(0.01) === MIN_SCALE);
  check('scale above maximum clamps to 2.20', clampScale(9.5) === MAX_SCALE);
  check('NaN scale falls back to minimum', clampScale(Number.NaN) === MIN_SCALE);

  const base = createDefaultRoomTransform();
  const draggedWildRight = applyScreenDrag(base, 10_000, -10_000, 375, 812);
  const draggedWildLeft = applyScreenDrag(base, -10_000, 10_000, 375, 812);
  const limits = safeOffsetLimits(base.scale);
  check('wild drag right/up clamps strictly inside +maxX/+maxY', draggedWildRight.x === limits.maxX && draggedWildRight.y === limits.maxY);
  check('wild drag left/down clamps strictly inside -maxX/-maxY', draggedWildLeft.x === -limits.maxX && draggedWildLeft.y === -limits.maxY);

  // At 2.2x scale, safe limits tighten further so model cannot be pushed off-screen
  const bigLimits = safeOffsetLimits(MAX_SCALE);
  check('extreme scale tightens safe offset limits', bigLimits.maxX < limits.maxX && bigLimits.maxY < limits.maxY);
  const clampedBig = clampRoomPosition(0.9, -0.9, MAX_SCALE);
  check('position clamped tightly at 2.2x scale', clampedBig.x === bigLimits.maxX && clampedBig.y === -bigLimits.maxY);

  // World position remains comfortably inside frustum half-extents
  const frustum = visibleFrustumAtOrigin(375, 812);
  const worldRight = transformToWorldPosition(draggedWildRight, 375, 812);
  check('world X stays strictly inside visible frustum', Math.abs(worldRight.worldX) < frustum.width * 0.45);
}

// 3. Pinch gesture jump protection
{
  const base = { ...createDefaultRoomTransform(), x: 0.12, y: -0.05, scale: 1.1 };
  const anchor = {
    startDistance: 120,
    startScale: base.scale,
    startMidX: 200,
    startMidY: 400,
    startX: base.x,
    startY: base.y,
  };
  // Identical distance & midpoint on pinch start must produce zero jump
  const startSnap = applyPinchAnchor(anchor, 120, 200, 400, 375, 812, base);
  check('pinch start produces zero position or scale jump', approx(startSnap.scale, 1.1) && approx(startSnap.x, 0.12) && approx(startSnap.y, -0.05));

  const pinchedOut = applyPinchAnchor(anchor, 600, 200, 400, 375, 812, base);
  check('extreme pinch out clamps to 2.20x', pinchedOut.scale === MAX_SCALE);

  const pinchedIn = applyPinchAnchor(anchor, 5, 200, 400, 375, 812, base);
  check('extreme pinch in clamps to 0.30x', pinchedIn.scale === MIN_SCALE);
}

// 4. Precision nudge, step scale, 360° wrap, tilt, brightness, shadow bounds
{
  const base = createDefaultRoomTransform();
  const left = nudgeRoomPosition(base, 'left', 0.025);
  const right = nudgeRoomPosition(base, 'right', 0.025);
  const up = nudgeRoomPosition(base, 'up', 0.025);
  const down = nudgeRoomPosition(base, 'down', 0.025);
  check('nudge left decreases x', approx(left.x, -0.025) && left.y === 0);
  check('nudge right increases x', approx(right.x, 0.025) && right.y === 0);
  check('nudge up increases y', approx(up.y, 0.025) && up.x === 0);
  check('nudge down decreases y', approx(down.y, -0.025) && down.x === 0);

  check('stepRoomScale +0.05 from 1.00 -> 1.05', stepRoomScale(1.0, 0.05) === 1.05);
  check('stepRoomScale -0.05 from 0.30 stays 0.30', stepRoomScale(0.3, -0.05) === MIN_SCALE);

  check('wrapAngleDeg wraps negative -45 -> 315', wrapAngleDeg(-45) === 315);
  check('wrapAngleDeg wraps 360 -> 0', wrapAngleDeg(360) === 0);
  check('wrapAngleDeg wraps 405 -> 45', wrapAngleDeg(405) === 45);
  check('wrapAngleDeg wraps -360 -> 0', wrapAngleDeg(-360) === 0);

  check('tilt clamps low to -20', clampTiltDeg(-90) === MIN_TILT_DEG);
  check('tilt clamps high to +35', clampTiltDeg(80) === MAX_TILT_DEG);
  check('brightness clamps to [0.65, 1.45]', clampBrightness(0.1) === MIN_BRIGHTNESS && clampBrightness(3) === MAX_BRIGHTNESS);
  check('shadow clamps to [0, 1]', clampShadow(-0.5) === MIN_SHADOW && clampShadow(2) === MAX_SHADOW);

  const clampedAll = clampRoomTransform({
    x: 5,
    y: -5,
    scale: 10,
    rotationDeg: -90,
    tiltDeg: 90,
    brightness: 2,
    shadow: -1,
  });
  check(
    'clampRoomTransform clamps every field together',
    clampedAll.scale === MAX_SCALE &&
      clampedAll.rotationDeg === 270 &&
      clampedAll.tiltDeg === MAX_TILT_DEG &&
      clampedAll.brightness === MAX_BRIGHTNESS &&
      clampedAll.shadow === MIN_SHADOW,
  );
}

// 5. Object-cover video-to-canvas crop math across phone (375x812), tablet (768x1024), desktop (1280x800)
{
  const viewports = [
    { label: 'phone portrait 375x812', vw: 375, vh: 812 },
    { label: 'tablet portrait 768x1024', vw: 768, vh: 1024 },
    { label: 'desktop landscape 1280x800', vw: 1280, vh: 800 },
  ];

  // Landscape 1920x1080 camera stream
  for (const vp of viewports) {
    const cap = computeCaptureDimensions(vp.vw, vp.vh, 2, 1920);
    const crop = computeObjectCoverCrop(1920, 1080, cap.width, cap.height);
    const cropAspect = crop.sw / crop.sh;
    const dstAspect = cap.width / cap.height;
    check(`1920x1080 -> ${vp.label} crop preserves exact aspect ratio`, approx(cropAspect, dstAspect, 1e-3));
    check(`1920x1080 -> ${vp.label} crop stays inside source bounds`, crop.sx >= -1e-6 && crop.sy >= -1e-6 && crop.sx + crop.sw <= 1920.001 && crop.sy + crop.sh <= 1080.001);
    check(`1920x1080 -> ${vp.label} capture max edge <= 1920`, Math.max(cap.width, cap.height) <= 1920);
    check(`1920x1080 -> ${vp.label} capture matches viewport aspect`, approx(cap.width / cap.height, vp.vw / vp.vh, 0.01));
  }

  // Portrait 1080x1920 mobile camera stream into landscape desktop 1280x800
  const portraitCrop = computeObjectCoverCrop(1080, 1920, 1280, 800);
  check('portrait 1080x1920 -> 1280x800 crops vertically symmetrically', approx(portraitCrop.sx, 0) && portraitCrop.sy > 0 && approx(portraitCrop.sw / portraitCrop.sh, 1280 / 800, 1e-3));
}

// 6. Filename sanitization (price-free, safe slug)
{
  check('filename slug normalizes SKU cleanly', buildRoomPhotoFilename('WW-SOFA 101 / Oak') === 'indfurn-ww-sofa-101-oak-room.jpg');
  check('empty filename falls back cleanly', buildRoomPhotoFilename('   ') === 'indfurn-piece-room.jpg');
}

console.log(`check-ar-studio: ${count - failed} of ${count} passed`);
if (failed > 0) process.exit(1);
