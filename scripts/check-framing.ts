/*
 * Checks the automatic photo framing rules (src/lib/images/framing.ts). No database, no browser:
 *   npx tsx scripts/check-framing.ts
 */
import assert from 'node:assert/strict';
import {
  BANNER_MIN_VISIBLE_SHARE,
  LEVEL_MAX_ZOOM,
  ODD_SHAPE_TOLERANCE,
  aspectMismatchRatio,
  bannerFraming,
  bannerShowsWhole,
  computeSubjectLevelling,
  formatLevellingTransform,
  getPhotoFrameMode,
  inspectCanvasLevelling,
  isOddShape,
  isSmallThumbnail,
  visibleShareOnCover,
} from '../src/lib/images/framing';

let checks = 0;
const ok = (cond: unknown, msg: string) => {
  checks++;
  assert.ok(cond, msg);
};
const near = (a: number, b: number, msg: string, eps = 1e-6) => {
  checks++;
  assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);
};

/** Helper to paint a synthetic RGBA image buffer for levelling checks. */
function makeBuffer(w: number, h: number, fill: [number, number, number, number]): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) buf.set(fill, i * 4);
  return buf;
}

function paintRect(buf: Uint8ClampedArray, w: number, x0: number, y0: number, x1: number, y1: number, colour: [number, number, number, number]) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      buf.set(colour, (y * w + x) * 4);
    }
  }
}

// 1. Constants match the approved Batch 2 rules.
near(ODD_SHAPE_TOLERANCE, 0.03, '3% odd-shape tolerance');
near(BANNER_MIN_VISIBLE_SHARE, 0.75, '75% banner visibility rule');
near(LEVEL_MAX_ZOOM, 1.2, '1.2x levelling cap');
ok(isSmallThumbnail(48) && isSmallThumbnail(64) && isSmallThumbnail(79), 'thumbnails under 80px');
ok(!isSmallThumbnail(80) && !isSmallThumbnail(120), '80px and above are not small thumbnails');

// 2. Square, 4:5 portrait, 16:9 landscape and exact 3% boundary checks.
{
  near(aspectMismatchRatio(1080, 1080, 1, 1), 0, '1080x1080 in 1:1 is exact');
  ok(!isOddShape(1080, 1080, 1, 1), 'square in square is plain');
  assert.deepEqual(getPhotoFrameMode(1080, 1080, 1, 1), { mode: 'plain', mismatch: 0, exposeAxis: null });
  checks++;

  // Exact 3% boundary stays plain (inclusive, floating-point safe).
  ok(!isOddShape(1030, 1000, 1, 1), '1030x1000 (exact 3.0% wide) stays plain');
  ok(!isOddShape(1000, 1030, 1, 1), '1000x1030 (exact 3.0% tall) stays plain');
  ok(!isOddShape(1025, 1000, 1, 1), '2.5% wide stays plain');

  // Strictly beyond 3% triggers soft backdrop on the exposed axis.
  ok(isOddShape(1031, 1000, 1, 1), '1031x1000 (3.1% wide) is odd shape');
  ok(isOddShape(1000, 1031, 1, 1), '1000x1031 (3.1% tall) is odd shape');
  assert.equal(getPhotoFrameMode(1080, 1350, 1, 1).mode, 'soft', '4:5 portrait in square triggers soft frame');
  assert.equal(getPhotoFrameMode(1080, 1350, 1, 1).exposeAxis, 'x', '4:5 portrait in square exposes left/right bars');
  assert.equal(getPhotoFrameMode(1920, 1080, 1, 1).mode, 'soft', '16:9 landscape in square triggers soft frame');
  assert.equal(getPhotoFrameMode(1920, 1080, 1, 1).exposeAxis, 'y', '16:9 landscape in square exposes top/bottom bars');
  checks += 4;

  // Phone product-detail stage wider than tall (e.g. 343x293 = 1.17:1) softens even a 1:1 photo.
  const phoneStage = getPhotoFrameMode(1080, 1080, 343, 293);
  ok(phoneStage.mode === 'soft' && phoneStage.exposeAxis === 'x', '1:1 photo on wider phone stage fills side bars with blur');

  // Invalid inputs safely fall back to plain.
  ok(!isOddShape(0, 100, 1, 1) && !isOddShape(100, -5, 1, 1) && !isOddShape(Number.NaN, 100, 1, 1), 'invalid dims stay plain');
}

// 3. 75% banner fill rule across phone (4:3), tablet (16:9), desktop (1344/594), square card (1:1), and exact boundary.
{
  const phoneAspect = 4 / 3;
  const tabletAspect = 16 / 9;
  const desktopAspect = 1344 / 594;

  // 4:5 portrait slide: fails 75% on phone (60%), tablet (45%), desktop (35%); passes on square card (80%).
  const p45 = { w: 1080, h: 1350, fx: 50, fy: 30 };
  near(visibleShareOnCover(p45.w, p45.h, desktopAspect, 1), 0.8 / desktopAspect, '4:5 on desktop ~35%');
  ok(bannerShowsWhole(p45, phoneAspect), '4:5 on 4:3 phone shows whole (60%)');
  ok(bannerShowsWhole(p45, tabletAspect), '4:5 on 16:9 tablet shows whole (45%)');
  ok(bannerShowsWhole(p45, desktopAspect), '4:5 on desktop shows whole (35%)');
  ok(!bannerShowsWhole(p45, 1), '4:5 on square deck card fills (80%)');

  // 5:4 slide: passes on phone (93.75%) and square (80%); fails on tablet (70.3%) and desktop (55.2%).
  const p54 = { w: 1250, h: 1000, fx: 25, fy: 75 };
  ok(!bannerShowsWhole(p54, phoneAspect), '5:4 on 4:3 phone fills');
  ok(bannerShowsWhole(p54, tabletAspect), '5:4 on 16:9 tablet shows whole');
  ok(bannerShowsWhole(p54, desktopAspect), '5:4 on desktop shows whole');
  ok(!bannerShowsWhole(p54, 1), '5:4 on square deck card fills');

  // 16:9 slide: exact 75% boundary on 4:3 phone (1.333 / 1.778 = 0.75) -> fills; tablet 100% -> fills; desktop 78.6% -> fills; square 56.25% -> whole.
  const p169 = { w: 1920, h: 1080, fx: 20, fy: 50 };
  near(visibleShareOnCover(p169.w, p169.h, phoneAspect, 1), 0.75, '16:9 on 4:3 is exactly 75%');
  ok(!bannerShowsWhole(p169, phoneAspect), 'exact 75% visibility fills cleanly');
  ok(!bannerShowsWhole(p169, tabletAspect), '16:9 on 16:9 tablet fills');
  ok(!bannerShowsWhole(p169, desktopAspect), '16:9 on desktop fills (78.6%)');
  ok(bannerShowsWhole(p169, 1), '16:9 on square deck card shows whole (56.25%)');

  // Just below 75% (e.g. 749/1000) shows whole; exact 750/1000 fills.
  ok(!bannerShowsWhole({ w: 1000, h: 1000 }, 1000 / 750), 'exact 0.75 fills');
  ok(bannerShowsWhole({ w: 1000, h: 1000 }, 1000 / 749), '0.749 shows whole');

  // Focal point crop window stays within [0, 1] and matches visibleShare.
  const croppedLeft = bannerFraming({ w: 1920, h: 1080, fx: 0, fy: 50 }, phoneAspect);
  assert.equal(croppedLeft.mode, 'fill');
  assert.equal(croppedLeft.objectPosition, '0% 50%');
  near(croppedLeft.crop.x0, 0, 'fx=0 hugs left edge');
  near(croppedLeft.crop.x1 - croppedLeft.crop.x0, 0.75, 'visible width equals 75%');

  const croppedRight = bannerFraming({ w: 1920, h: 1080, fx: 100, fy: 50 }, phoneAspect);
  near(croppedRight.crop.x1, 1, 'fx=100 hugs right edge');
  near(croppedRight.crop.x0, 0.25, 'fx=100 starts at 25%');

  const wholePortrait = bannerFraming({ w: 1080, h: 1350, fx: 50, fy: 80 }, desktopAspect);
  assert.equal(wholePortrait.mode, 'whole');
  assert.equal(wholePortrait.objectPosition, '50% 80%');
  checks += 4;
}

// 4. Large-view levelling checks: plain edges + zoom cap + centring + room/edge rejection.
{
  const W = 100;
  const H = 100;

  // Case A: Small centred subject (50x50 = 50% of frame) on plain studio white -> desires 0.84/0.5 = 1.68, capped strictly at 1.2x.
  const smallCentered = makeBuffer(W, H, [250, 248, 245, 255]);
  paintRect(smallCentered, W, 25, 25, 75, 75, [90, 60, 40, 255]);
  const resA = computeSubjectLevelling(smallCentered, W, H);
  ok(resA.levelled, 'plain studio small subject is levelled');
  near(resA.scale, 1.2, 'zoom strictly capped at 1.2x');
  near(resA.offsetX, 0, 'centred subject has zero x offset');
  near(resA.offsetY, 0, 'centred subject has zero y offset');
  ok(resA.subjectBox !== null, 'returns subject bounding box');

  // Case B: Medium subject (75x70 = 75% dominant) -> scale = 0.84 / 0.75 = 1.12x (under the cap).
  const medium = makeBuffer(W, H, [245, 245, 245, 255]);
  paintRect(medium, W, 12, 15, 87, 85, [50, 70, 60, 255]);
  const resB = computeSubjectLevelling(medium, W, H);
  ok(resB.levelled, 'medium plain-edge subject is levelled');
  near(resB.scale, 1.12, 'targets ~84% of frame', 0.005);

  // Case C: Off-centre subject (40x40 shifted left: x=[10,50], y=[30,70]) -> zooms 1.2x and shifts right, clamped so image never pulls inside frame.
  const offCentre = makeBuffer(W, H, [255, 255, 255, 255]);
  paintRect(offCentre, W, 10, 30, 50, 70, [110, 50, 30, 255]);
  const resC = computeSubjectLevelling(offCentre, W, H);
  ok(resC.levelled, 'off-centre subject is levelled');
  near(resC.scale, 1.2, 'off-centre capped at 1.2x');
  ok(resC.offsetX > 0 && resC.offsetX <= 0.1 + 1e-6, 'shifts right without exposing left edge');
  ok(resC.transform.startsWith('translate(') && resC.transform.includes('scale(1.2)'), 'formats translate before scale');

  // Case D: Caller tries maxZoom=2.0 -> STILL clamped to 1.2x.
  const clamped = computeSubjectLevelling(smallCentered, W, H, { maxZoom: 2.0 });
  near(clamped.scale, 1.2, 'maxZoom option cannot exceed 1.2x');

  // Case E: Subject already fills 90% of frame -> neutral 1x transform.
  const large = makeBuffer(W, H, [255, 255, 255, 255]);
  paintRect(large, W, 5, 10, 95, 90, [40, 40, 40, 255]);
  const resE = computeSubjectLevelling(large, W, H);
  ok(!resE.levelled && resE.scale === 1 && resE.transform === 'none', 'already-full subject stays 1x');

  // Case F: Subject touches bottom edge (like a chair leg cropped at floor) -> neutral 1x.
  const touchesBottom = makeBuffer(W, H, [255, 255, 255, 255]);
  paintRect(touchesBottom, W, 30, 25, 70, 100, [80, 55, 35, 255]);
  const resF = computeSubjectLevelling(touchesBottom, W, H);
  ok(!resF.levelled && resF.scale === 1 && resF.transform === 'none', 'subject touching bottom edge stays 1x');

  // Case G: Subject touches left edge -> neutral 1x.
  const touchesLeft = makeBuffer(W, H, [255, 255, 255, 255]);
  paintRect(touchesLeft, W, 0, 25, 60, 75, [80, 55, 35, 255]);
  const resG = computeSubjectLevelling(touchesLeft, W, H);
  ok(!resG.levelled && resG.scale === 1 && resG.transform === 'none', 'subject touching left edge stays 1x');

  // Case H: Room background (wall on top, wood floor on bottom) -> neutral 1x.
  const room = makeBuffer(W, H, [235, 230, 222, 255]);
  paintRect(room, W, 0, 70, W, H, [130, 95, 65, 255]); // floor across bottom edge
  paintRect(room, W, 25, 30, 75, 78, [60, 60, 65, 255]);
  const resH = computeSubjectLevelling(room, W, H);
  ok(!resH.levelled && resH.scale === 1 && resH.transform === 'none', 'room background with different floor stays 1x');

  // Case I: Textured / noisy edge background -> neutral 1x.
  const textured = makeBuffer(W, H, [200, 200, 200, 255]);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = (x * 37 + y * 53) % 2 === 0 ? 175 : 225;
      textured.set([v, v - 10, v - 5, 255], (y * W + x) * 4);
    }
  }
  paintRect(textured, W, 30, 30, 70, 70, [40, 20, 10, 255]);
  const resI = computeSubjectLevelling(textured, W, H);
  ok(!resI.levelled && resI.scale === 1 && resI.transform === 'none', 'textured backdrop stays 1x');

  // Case J: Blank canvas (no subject) -> neutral 1x.
  const blank = makeBuffer(W, H, [255, 255, 255, 255]);
  const resJ = computeSubjectLevelling(blank, W, H);
  ok(!resJ.levelled && resJ.scale === 1 && resJ.transform === 'none', 'blank canvas stays 1x');

  // Case K: Canvas wrapper works with mock 2D context and safely catches SecurityError.
  const mockCanvas = {
    width: W,
    height: H,
    getContext: () => ({ getImageData: () => ({ data: medium }) }),
  };
  ok(inspectCanvasLevelling(mockCanvas).levelled, 'inspectCanvasLevelling reads 2D image data');
  const taintedCanvas = {
    width: W,
    height: H,
    getContext: () => ({
      getImageData: () => {
        throw new Error('SecurityError');
      },
    }),
  };
  assert.equal(inspectCanvasLevelling(taintedCanvas).transform, 'none', 'tainted canvas fails safe to 1x');
  checks++;

  // Case L: Transparent studio background composites to plain white and levels properly.
  const transparent = makeBuffer(W, H, [0, 0, 0, 0]);
  paintRect(transparent, W, 25, 25, 75, 75, [70, 50, 35, 255]);
  const resL = computeSubjectLevelling(transparent, W, H);
  ok(resL.levelled && resL.scale === 1.2, 'transparent studio backdrop levels cleanly');

  assert.equal(formatLevellingTransform(1, 0, 0), 'none');
  checks++;
}

console.log(`framing: ${checks} checks passed.`);
