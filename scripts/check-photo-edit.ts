/*
 * Checks the geometry behind the product photo studio (src/lib/images/photo-edit.ts). No database, no browser:
 *   npx tsx scripts/check-photo-edit.ts
 * The canvas drawing itself is checked in a browser (see the notes in docs/TASKS.md).
 */
import assert from 'node:assert/strict';
import {
  FRAMES,
  adjustPixels,
  applyMatrix,
  averageEdgeColour,
  backdropColour,
  baseScale,
  centreEdit,
  clampEdit,
  cornersOutside,
  defaultEdit,
  editMatrix,
  exportSize,
  filterCss,
  initialEditForPhoto,
  invert,
  mismatchNote,
  panEdit,
  ratioLabel,
  reframeEdit,
  scaleOf,
  turnEdit,
  zoomEdit,
  type Dims,
  type PhotoEdit,
  type Quarter,
} from '../src/lib/images/photo-edit';

let checks = 0;
const ok = (cond: unknown, msg: string) => {
  checks++;
  assert.ok(cond, msg);
};
const near = (a: number, b: number, msg: string, eps = 1e-6) => {
  checks++;
  assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);
};

const SIZES: Dims[] = [
  { w: 1920, h: 1080 }, // 16:9
  { w: 1080, h: 1920 }, // 9:16
  { w: 1500, h: 1500 },
  { w: 4000, h: 3000 },
  { w: 3000, h: 4000 },
  { w: 640, h: 360 },
  { w: 300, h: 300 },
  { w: 2400, h: 600 },
];
const QUARTERS: Quarter[] = [0, 90, 180, 270];

// Small seeded generator so a failure repeats.
let seed = 12345;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

// 1. Fill: every frame corner stays inside the picture, at every quarter, straighten, zoom and any pan the clamp allows.
let fillCases = 0;
for (const dims of SIZES) {
  for (const aspect of ['square', 'portrait', 'banner', 'cinema'] as const) {
    for (const quarter of QUARTERS) {
      for (const straighten of [-15, -7.5, -0.4, 0, 3, 15]) {
        for (let i = 0; i < 12; i++) {
          const wild: PhotoEdit = {
            ...defaultEdit(aspect),
            quarter,
            straighten,
            zoom: 1 + rand() * 2.2 - 0.1, // includes out-of-range values on purpose
            ox: (rand() - 0.5) * 6000,
            oy: (rand() - 0.5) * 6000,
            flipH: rand() > 0.5,
            flipV: rand() > 0.5,
          };
          const e = clampEdit(wild, dims);
          fillCases++;
          assert.equal(cornersOutside(e, dims, 1e-4), 0, `Fill exposed a corner: ${JSON.stringify({ dims, e })}`);
          ok(e.zoom >= 1 && e.zoom <= 3, 'zoom range');
        }
      }
    }
  }
}
console.log(`Fill covers the frame in ${fillCases} random cases (4 quarters, +-15 deg, flips, all four frames).`);

// 2. Fill at zoom 1 straight-on: the picture's short side meets the frame exactly (no more enlarging than needed).
{
  const wide = defaultEdit('square');
  near(baseScale(wide, { w: 1920, h: 1080 }), 1200 / 1080, '16:9 into 1:1 covers by height');
  near(baseScale(wide, { w: 1080, h: 1920 }), 1200 / 1080, '9:16 into 1:1 covers by width');
  near(baseScale({ ...wide, quarter: 90 }, { w: 1920, h: 1080 }), 1200 / 1080, 'a quarter turn swaps the sides');
  near(baseScale(defaultEdit('portrait'), { w: 1500, h: 1500 }), 1350 / 1500, '1:1 into 4:5 covers by height');
  // Straightening needs a larger scale than straight, and never a smaller one.
  const flat = baseScale(wide, { w: 1500, h: 1500 });
  ok(baseScale({ ...wide, straighten: 15 }, { w: 1500, h: 1500 }) > flat, 'straighten enlarges to keep the corners covered');
  near(baseScale({ ...wide, straighten: -15 }, { w: 1500, h: 1500 }), baseScale({ ...wide, straighten: 15 }, { w: 1500, h: 1500 }), 'symmetric');
}

// 3. Fit: the whole turned picture sits inside the frame with the inset; zoom 1 touches the inset on one axis.
{
  for (const dims of SIZES) {
    for (const quarter of QUARTERS) {
      for (const straighten of [0, 8, -15]) {
        const e = clampEdit({ ...defaultEdit('square'), mode: 'fit', quarter, straighten, inset: 0.06 }, dims);
        const s = scaleOf(e, dims);
        const inv = editMatrix(e, dims);
        // Map the picture's own corners to the frame: all must be inside the frame, inset respected (1e-6 slack).
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const [x, y] of [[0, 0], [dims.w, 0], [0, dims.h], [dims.w, dims.h]] as const) {
          const [fx, fy] = applyMatrix(inv, x, y);
          minX = Math.min(minX, fx);
          maxX = Math.max(maxX, fx);
          minY = Math.min(minY, fy);
          maxY = Math.max(maxY, fy);
        }
        const pad = 0.06 * 1200;
        ok(minX >= pad - 1e-6 && maxX <= 1200 - pad + 1e-6 && minY >= pad - 1e-6 && maxY <= 1200 - pad + 1e-6, `Fit keeps the whole picture inset: ${JSON.stringify({ dims, quarter, straighten, minX, maxX, minY, maxY, s })}`);
        ok(Math.abs(maxX - minX - (1200 - 2 * pad)) < 1e-6 || Math.abs(maxY - minY - (1200 - 2 * pad)) < 1e-6, 'one axis exactly fills the inset box');
      }
    }
  }
  // Inset 0 touches the frame edge; 12% leaves 12% each side.
  const zero = clampEdit({ ...defaultEdit('square'), mode: 'fit', inset: 0 }, { w: 1920, h: 1080 });
  near(scaleOf(zero, { w: 1920, h: 1080 }) * 1920, 1200, 'inset 0 spans the frame');
  const big = clampEdit({ ...defaultEdit('square'), mode: 'fit', inset: 0.5 }, { w: 1920, h: 1080 });
  near(big.inset, 0.12, 'inset is capped at 12%');
  // Pan stays on the frame in Fit when the picture is smaller than the frame, and may travel when zoomed in.
  const fit = clampEdit({ ...defaultEdit('square'), mode: 'fit' }, { w: 1920, h: 1080 });
  const pushed = panEdit(fit, { w: 1920, h: 1080 }, 9999, 9999);
  const m = editMatrix(pushed, { w: 1920, h: 1080 });
  for (const [x, y] of [[0, 0], [1920, 1080]] as const) {
    const [fx, fy] = applyMatrix(m, x, y);
    ok(fx >= -1e-6 && fx <= 1200 + 1e-6 && fy >= -1e-6 && fy <= 1200 + 1e-6, 'Fit never pans the picture off the frame');
  }
}

// 4. Zoom keeps the point under the finger, as long as the clamp does not stop it.
{
  const dims = { w: 4000, h: 3000 };
  let e = zoomEdit(defaultEdit('square'), dims, 2); // centred zoom
  const [px, py] = applyMatrix(invert(editMatrix(e, dims)), 700, 500);
  e = zoomEdit(e, dims, 2.6, 700, 500);
  const [qx, qy] = applyMatrix(invert(editMatrix(e, dims)), 700, 500);
  near(px, qx, 'zoom keeps the picture point under the pointer (x)', 1e-4);
  near(py, qy, 'zoom keeps the picture point under the pointer (y)', 1e-4);
  near(zoomEdit(defaultEdit('square'), dims, 99).zoom, 3, 'zoom max');
  near(zoomEdit(defaultEdit('square'), dims, 0).zoom, 1, 'zoom min');
  const centred = centreEdit(e, dims);
  ok(centred.zoom === 1 && centred.ox === 0 && centred.oy === 0, 'Centre resets zoom and offset');
}

// 5. Quarter turns, flips and straighten agree with hand-worked corner positions.
{
  const dims = { w: 1000, h: 500 };
  const e = defaultEdit('square');
  // Straight, fill: scale 2.4; the picture centre is the frame centre; the left edge of the picture is at x = 600 - 500*2.4.
  const m0 = editMatrix(e, dims);
  const [cx, cy] = applyMatrix(m0, 500, 250);
  near(cx, 600, 'centre x');
  near(cy, 600, 'centre y');
  // Turn right: the picture's top-left corner goes to the top-right of the turned picture.
  const right = turnEdit(e, dims, 90);
  ok(right.quarter === 90, 'turn right');
  const [tx, ty] = applyMatrix(editMatrix({ ...right, mode: 'fit', inset: 0 }, dims), 0, 0);
  ok(tx > 600 && ty < 600, 'a right turn sends the top-left corner to the top-right');
  const left = turnEdit(e, dims, -90);
  ok(left.quarter === 270, 'turn left');
  ok(turnEdit(turnEdit(e, dims, 90), dims, 90).quarter === 180, 'two turns');
  // Flip horizontal mirrors what is seen: the picture's left edge moves to the right side of the frame.
  const fx0 = applyMatrix(editMatrix({ ...e, mode: 'fit', inset: 0 }, dims), 0, 250)[0];
  const fx1 = applyMatrix(editMatrix({ ...e, mode: 'fit', inset: 0, flipH: true }, dims), 0, 250)[0];
  near(fx0 + fx1, 1200, 'flip H mirrors about the frame centre');
  // Flip after a turn is still a flip of what is seen: horizontal flip of a turned picture mirrors left/right of the screen.
  const turned = { ...e, mode: 'fit' as const, inset: 0, quarter: 90 as Quarter };
  const a = applyMatrix(editMatrix(turned, dims), 0, 0);
  const b = applyMatrix(editMatrix({ ...turned, flipH: true }, dims), 0, 0);
  near(a[0] + b[0], 1200, 'flip H after a turn mirrors the screen x');
  near(a[1], b[1], 'flip H after a turn keeps screen y');
  const v = applyMatrix(editMatrix({ ...turned, flipV: true }, dims), 0, 0);
  near(a[0], v[0], 'flip V after a turn keeps screen x');
  near(a[1] + v[1], 1200, 'flip V after a turn mirrors screen y');
  // Straighten +10 turns the picture clockwise (canvas convention): a point right of centre moves down.
  const st = { ...e, mode: 'fit' as const, inset: 0, straighten: 10 };
  const [sx, sy] = applyMatrix(editMatrix(st, { w: 1000, h: 500 }), 1000, 250);
  ok(sy > 600 && sx > 600, 'straighten +10 rotates clockwise on screen');
}

// 6. Export size: full size for a big picture, never above 1.25x the picture's own detail, never under half.
{
  const sq = (dims: Dims) => exportSize(clampEdit(defaultEdit('square'), dims), dims);
  assert.deepEqual(sq({ w: 1920, h: 1080 }), { w: 1200, h: 1200 });
  assert.deepEqual(sq({ w: 4000, h: 3000 }), { w: 1200, h: 1200 });
  assert.deepEqual(exportSize(clampEdit(defaultEdit('portrait'), { w: 3000, h: 4000 }), { w: 3000, h: 4000 }), { w: 1080, h: 1350 });
  assert.deepEqual(sq({ w: 200, h: 200 }), { w: 600, h: 600 });
  const mid = sq({ w: 800, h: 800 });
  ok(mid.w >= 600 && mid.w < 1200 && mid.w === mid.h, 'a mid-size picture is shrunk to about 1.25x its detail');
  const p = exportSize(clampEdit(defaultEdit('portrait'), { w: 300, h: 300 }), { w: 300, h: 300 });
  ok(p.w === 540 && p.h === 675, 'portrait floor is half the frame');
  checks += 5;
}

// 7. Reframing and the mismatch note.
{
  const dims = { w: 1920, h: 1080 };
  const e = panEdit(zoomEdit(defaultEdit('square'), dims, 2), dims, -200, 0);
  const r = reframeEdit(e, dims, { aspect: 'portrait' });
  ok(r.aspect === 'portrait' && r.zoom === 1 && r.ox === 0 && r.oy === 0, 'a new aspect starts centred');
  assert.equal(mismatchNote({ w: 1920, h: 1080 }, 'square'), 'Original 16:9 → Framed to 1:1 for catalogue');
  assert.equal(mismatchNote({ w: 1080, h: 1920 }, 'square'), 'Original 9:16 → Framed to 1:1 for catalogue');
  assert.equal(mismatchNote({ w: 1000, h: 1000 }, 'square'), null);
  assert.equal(mismatchNote({ w: 1000, h: 900 }, 'square'), null); // 1.11
  assert.equal(mismatchNote({ w: 1000, h: 1250 }, 'portrait')?.includes('4:5'), true);
  assert.equal(mismatchNote({ w: 1000, h: 800 }, 'square')?.startsWith('Original 5:4'), true); // 1.25
  assert.equal(ratioLabel({ w: 1234, h: 987 }), '5:4');
  assert.equal(ratioLabel({ w: 1000, h: 333 }), '1000×333');
  checks += 8;
}

// 7b. Home banner frames (2026-12-21): sizes, the note, export size and reframing.
{
  assert.deepEqual([FRAMES.banner.w, FRAMES.banner.h], [2400, 1350]);
  near(FRAMES.cinema.w / FRAMES.cinema.h, 1344 / 594, 'cinema is the desktop stage shape', 2e-3);
  assert.equal(mismatchNote({ w: 1920, h: 1080 }, 'banner'), null);
  assert.equal(mismatchNote({ w: 1600, h: 900 }, 'cinema'), 'Original 16:9 → Framed to Cinema for Home banner');
  assert.equal(mismatchNote({ w: 1000, h: 1000 }, 'banner'), 'Original 1:1 → Framed to 16:9 for Home banner');
  assert.deepEqual(exportSize(clampEdit(defaultEdit('banner'), { w: 4000, h: 2250 }), { w: 4000, h: 2250 }), { w: 2400, h: 1350 });
  assert.deepEqual(exportSize(clampEdit(defaultEdit('banner'), { w: 400, h: 225 }), { w: 400, h: 225 }), { w: 1200, h: 675 });
  const dims = { w: 3000, h: 2000 };
  const r = reframeEdit(panEdit(zoomEdit(defaultEdit('banner'), dims, 2), dims, 300, 0), dims, { aspect: 'cinema' });
  ok(r.aspect === 'cinema' && r.zoom === 1 && r.ox === 0 && r.oy === 0, 'banner to cinema starts centred');
  checks += 8;
}

// 8. Adjustments: the CSS text and the pixel fallback agree with the CSS definitions.
{
  assert.equal(filterCss({ brightness: 100, contrast: 100, saturation: 100 }), '');
  assert.equal(filterCss({ brightness: 110, contrast: 100, saturation: 80 }), 'brightness(1.1) saturate(0.8)');
  const px = new Uint8ClampedArray([100, 150, 200, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
  const copy = new Uint8ClampedArray(px);
  adjustPixels(copy, { brightness: 100, contrast: 100, saturation: 100 });
  assert.deepEqual([...copy], [...px], 'identity leaves pixels alone');
  const bright = new Uint8ClampedArray(px);
  adjustPixels(bright, { brightness: 130, contrast: 100, saturation: 100 });
  assert.deepEqual([...bright.slice(0, 3)], [130, 195, 255], 'brightness multiplies and clamps');
  const grey = new Uint8ClampedArray(px);
  adjustPixels(grey, { brightness: 100, contrast: 100, saturation: 60 });
  ok(Math.abs(grey[0] - 100) < 60 && grey[0] > 100 && grey[2] < 200, 'less saturation pulls channels toward grey');
  const flat = new Uint8ClampedArray([128, 128, 128, 255]);
  adjustPixels(flat, { brightness: 100, contrast: 135, saturation: 100 });
  ok(Math.abs(flat[0] - 128) <= 1, 'contrast leaves mid-grey alone');
  checks += 3;
}

// 9. Auto Edge sampler.
{
  const w = 20;
  const h = 10;
  const img = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) img.set([250, 240, 230, 255], i * 4); // an off-white mat
  // A dark object in the middle must not count.
  for (let y = 3; y < 7; y++) for (let x = 6; x < 14; x++) img.set([10, 10, 10, 255], (y * w + x) * 4);
  assert.equal(averageEdgeColour(img, w, h), '#FAF0E6');
  // A different colour only on one side moves the average.
  for (let y = 0; y < h; y++) img.set([0, 0, 0, 255], (y * w) * 4);
  const mixed = averageEdgeColour(img, w, h);
  ok(mixed !== '#FAF0E6', 'one dark edge column moves the mean');
  assert.equal(averageEdgeColour(new Uint8ClampedArray(16), 2, 2), '#FFFFFF', 'transparent reads as white');
  assert.equal(backdropColour({ mode: 'fit', backdrop: 'stone' }, '#112233'), '#F4F1EB');
  assert.equal(backdropColour({ mode: 'fit', backdrop: 'edge' }, '#112233'), '#112233');
  assert.equal(backdropColour({ mode: 'fit', backdrop: 'edge' }, null), '#FFFFFF');
  assert.equal(backdropColour({ mode: 'fill', backdrop: 'stone' }, null), '#FFFFFF');
  checks += 6;
}

// 10. Frames.
assert.deepEqual([FRAMES.square.w, FRAMES.square.h, FRAMES.portrait.w, FRAMES.portrait.h], [1200, 1200, 1080, 1350]);
checks++;

// 11. Upload defaults (Batch 2): square opens on Fill; non-square opens on Fit with Auto edge; banners stay Fill.
{
  const sq = initialEditForPhoto({ w: 1080, h: 1080 }, 'square');
  assert.equal(sq.mode, 'fill', 'square photo opens on Fill');
  assert.equal(sq.backdrop, 'white', 'square photo keeps white backdrop default');

  const nearSq = initialEditForPhoto({ w: 1020, h: 1000 }, 'square');
  assert.equal(nearSq.mode, 'fill', 'within-3% square photo opens on Fill');

  const portrait = initialEditForPhoto({ w: 1080, h: 1350 }, 'square');
  assert.equal(portrait.mode, 'fit', '4:5 portrait opens on Fit');
  assert.equal(portrait.backdrop, 'edge', '4:5 portrait enables Auto edge');

  const landscape = initialEditForPhoto({ w: 1920, h: 1080 }, 'square');
  assert.equal(landscape.mode, 'fit', '16:9 landscape opens on Fit');
  assert.equal(landscape.backdrop, 'edge', '16:9 landscape enables Auto edge');

  const banner = initialEditForPhoto({ w: 1920, h: 1080 }, 'banner');
  assert.equal(banner.mode, 'fill', '16:9 banner frame opens on Fill');
  checks += 7;
}

console.log(`photo-edit: ${checks} checks passed.`);
