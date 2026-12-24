/**
 * `npm run icons` — builds all INDFURN PWA icons from the 3 source artworks in `assets/app-icons/` (`team-ind`,
 * `partner-ind`, `admin-ind`) plus the QR center mark (`qr-mark.png`), push badge (`badge-96.png`), and the INDFURN emblem
 * browser tab / favicon set (`src/app/favicon.ico`, `src/app/icon.png`, `src/app/apple-icon.png`) sourced from
 * `public/icons/qr-emblem-indfurn.png`.
 *
 * Processing rules:
 *   1. Each source artwork contains a pre-rounded squircle inside a transparent/dark outer margin. We detect the squircle
 *      and the white mark + text foreground inside it, then compute an exact Euclidean distance map from the foreground.
 *   2. Everything within 22 px of the mark/text (including 100% of the soft 3D drop shadow) is kept at full opacity, and
 *      fades smoothly (cosine ramp across 22..58 px) into a smooth C-infinity background gradient fitted directly to the
 *      source's clean interior ring. That completely removes the outer squircle edge, corners, vignette, and grey rings.
 *   3. Output variants per brand:
 *        - `any` (`192`, `512`): a curved-corner squircle (corner radius 22% of the size) with crisp TRANSPARENT outer corners and a
 *          faint inset hairline, so it never reads as a hard square in install prompts, desktop PWAs and browser tabs.
 *          Foreground height = 68% of the canvas.
 *        - iOS (`apple-180`): FULL-BLEED square, no transparent pixel (iOS fills transparency with black and applies its own
 *          mask). Foreground height = 66%.
 *        - Maskable (`maskable-192`, `maskable-512`): FULL-BLEED square with the foreground height = 58%, so every petal tip and
 *          label letter stays well inside the Android adaptive-icon safe zone (the launcher's own mask does the curving).
 *      Default internal aliases (`icon-192`, `icon-512`, `icon-maskable-192`, `icon-maskable-512`, `apple-touch-icon`,
 *      and `public/apple-touch-icon.png`) point to the Team icon; Staff ID QR codes use `qr-mark.png` separately.
 */
import { access, mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

type IconSpec = {
  key: 'team' | 'partner' | 'admin';
  sourceBase: string;
  solidBlack?: boolean;
};

const ICONS: readonly IconSpec[] = [
  { key: 'team', sourceBase: 'team-ind' },
  { key: 'partner', sourceBase: 'partner-ind' },
  { key: 'admin', sourceBase: 'admin-ind', solidBlack: true },
];

/** `any` icons: curved squircle, transparent corners. */
const ANY_FG_SHARE = 0.68;
/** iOS home-screen icon: full-bleed, the OS rounds it. Kept inside the ~68% inner zone. */
const APPLE_FG_SHARE = 0.66;
const MASKABLE_FG_SHARE = 0.58;
/** Corner radius of an `any` icon as a share of its size (112 / 512). */
const SQUIRCLE_RADIUS = 0.2188;
/** Inset hairline of an `any` icon: distance from the edge and stroke width, as shares of the size. */
const HAIRLINE_INSET = 0.028;
const HAIRLINE_WIDTH = 0.006;
const SQUIRCLE_INSET_PX = 10;
const SHADOW_KEEP_PX = 20;
const FADE_END_PX = 52;
const TEXT_KEEP_PX = 3;
const TEXT_FADE_END_PX = 14;

const LEGACY_STAFF_PALETTE = { ground: '#F4F4F2', mark: '#161615', stop: '#A6895B', mat: '#161615', matOpacity: 0.14 };

function legacyMonogramSvg() {
  const p = LEGACY_STAFF_PALETTE;
  const s = 34;
  const top = 146;
  const cap = 220;
  const mark = [
    `<rect x="142" y="${top}" width="${s}" height="${cap}"/>`,
    `<rect x="212" y="${top}" width="${s}" height="${cap}"/>`,
    `<rect x="212" y="${top}" width="110" height="${s}"/>`,
    `<rect x="212" y="240" width="86" height="${s - 2}"/>`,
  ].join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <rect width="512" height="512" rx="112" fill="${p.ground}"/>
  <rect x="30" y="30" width="452" height="452" rx="86" fill="none" stroke="${p.mat}" stroke-opacity="${p.matOpacity}" stroke-width="4"/>
  <g transform="translate(256 256) scale(1) translate(-256 -256)">
    <g fill="${p.mark}">${mark}</g>
    <rect x="336" y="${top + cap - s}" width="${s}" height="${s}" fill="${p.stop}"/>
  </g>
</svg>`;
}

/**
 * The push notification badge (96x96): the INDFURN emblem's silhouette, white on transparent. Android draws only the alpha
 * channel, so a badge with a background would show as a solid square.
 */
async function buildBadge(emblemPath: string, outPath: string) {
  const { data, info } = await sharp(emblemPath)
    .ensureAlpha()
    .trim()
    .resize(84, 84, { fit: 'inside', kernel: 'lanczos3' })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += 4) data[i] = data[i + 1] = data[i + 2] = 255;
  await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .extend({
      top: Math.floor((96 - info.height) / 2),
      bottom: Math.ceil((96 - info.height) / 2),
      left: Math.floor((96 - info.width) / 2),
      right: Math.ceil((96 - info.width) / 2),
      background: { r: 255, g: 255, b: 255, alpha: 0 },
    })
    .png({ compressionLevel: 9 })
    .toFile(outPath);
  console.log(`  ${path.relative(process.cwd(), outPath)}  96x96`);
}

async function resolveSourcePath(dir: string, base: string): Promise<string> {
  for (const ext of ['.png', '.jpg', '.jpeg']) {
    const candidate = path.join(dir, `${base}${ext}`);
    try {
      await access(candidate);
      return candidate;
    } catch {
      // try next extension
    }
  }
  throw new Error(`Missing source icon artwork for "${base}" in ${dir}`);
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

/** Solves a small linear system via Gaussian elimination with partial pivoting. */
function solveLinearSystem(A: number[][], B: number[]): number[] {
  const k = B.length;
  const M = A.map((row) => [...row]);
  const rhs = [...B];
  for (let i = 0; i < k; i++) {
    let piv = i;
    for (let r = i + 1; r < k; r++) if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
    [M[i], M[piv]] = [M[piv], M[i]];
    [rhs[i], rhs[piv]] = [rhs[piv], rhs[i]];
    for (let r = i + 1; r < k; r++) {
      const fac = M[r][i] / M[i][i];
      for (let c = i; c < k; c++) M[r][c] -= fac * M[i][c];
      rhs[r] -= fac * rhs[i];
    }
  }
  const coef = Array<number>(k).fill(0);
  for (let i = k - 1; i >= 0; i--) {
    let sum = rhs[i];
    for (let c = i + 1; c < k; c++) sum -= M[i][c] * coef[c];
    coef[i] = sum / M[i][i];
  }
  return coef;
}

/**
 * Computes exact squared Euclidean distance from every pixel in a `w x h` binary mask (`fg[i] === 1`)
 * using Felzenszwalb & Huttenlocher's linear-time 1D squared distance transform.
 */
function distanceTransform(fg: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e9;
  const d2 = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d2[i] = fg[i] ? 0 : INF;

  const f = new Float32Array(Math.max(w, h));
  const v = new Int32Array(Math.max(w, h));
  const z = new Float32Array(Math.max(w, h) + 1);

  const edt1d = (len: number, read: (i: number) => number, write: (i: number, val: number) => void) => {
    for (let i = 0; i < len; i++) f[i] = read(i);
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      const dx = q - v[k];
      write(q, dx * dx + f[v[k]]);
    }
  };

  for (let y = 0; y < h; y++) {
    const off = y * w;
    edt1d(w, (x) => d2[off + x], (x, val) => { d2[off + x] = val; });
  }
  for (let x = 0; x < w; x++) {
    edt1d(h, (y) => d2[y * w + x], (y, val) => { d2[y * w + x] = Math.sqrt(val); });
  }
  return d2;
}

type ChannelFits = { r: number[]; g: number[]; b: number[] };

type ProcessedArtwork = {
  croppedBuffer: Buffer;
  cropW: number;
  cropH: number;
  fgHeight: number;
  fgCenterX: number;
  fgCenterY: number;
  sqHalf: number;
  sqCenterXInCrop: number;
  sqCenterYInCrop: number;
  fits: ChannelFits | null;
};

async function prepareArtwork(spec: IconSpec, assetsDir: string): Promise<ProcessedArtwork> {
  const srcPath = await resolveSourcePath(assetsDir, spec.sourceBase);
  const { data, info } = await sharp(srcPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const w = info.width;
  const h = info.height;
  const at = (x: number, y: number): [number, number, number, number] => {
    const idx = (y * w + x) * 4;
    return [data[idx], data[idx + 1], data[idx + 2], data[idx + 3]];
  };

  const hasTransparentOuter = at(0, 0)[3] < 250;
  let minX = w;
  let minY = h;
  let maxX = 0;
  let maxY = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = at(x, y);
      const inside = hasTransparentOuter ? a > 10 : r > 12 || g > 12 || b > 12;
      if (inside) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX <= minX || maxY <= minY) {
    minX = Math.round(w * 0.15);
    maxX = Math.round(w * 0.85);
    minY = Math.round(h * 0.15);
    maxY = Math.round(h * 0.85);
  }

  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  const sqCx = (minX + maxX) / 2;
  const sqCy = (minY + maxY) / 2;
  const sqHalf = Math.max(bw, bh) / 2;

  const cropX = minX + SQUIRCLE_INSET_PX;
  const cropY = minY + SQUIRCLE_INSET_PX;
  const cropW = bw - 2 * SQUIRCLE_INSET_PX;
  const cropH = bh - 2 * SQUIRCLE_INSET_PX;

  // Detect foreground mask inside the interior, split into upper 3D mark (has drop shadow) and lower text (crisp, no shadow).
  const markMask = new Uint8Array(cropW * cropH);
  const textMask = new Uint8Array(cropW * cropH);
  const textSplitY = Math.round(cropH * 0.69);
  let fgMinY = cropH;
  let fgMaxY = 0;
  const safePad = 35;
  for (let y = safePad; y < cropH - safePad; y++) {
    for (let x = safePad; x < cropW - safePad; x++) {
      const [r, g, b, a] = at(cropX + x, cropY + y);
      if (a < 250) continue;
      const isFg = spec.solidBlack ? r > 20 || g > 20 || b > 20 : r > 180 && g > 180 && b > 180;
      if (isFg) {
        if (y < textSplitY) markMask[y * cropW + x] = 1;
        else textMask[y * cropW + x] = 1;
        if (y < fgMinY) fgMinY = y;
        if (y > fgMaxY) fgMaxY = y;
      }
    }
  }
  const fgHeight = fgMaxY - fgMinY + 1;
  const fgCenterY = (fgMinY + fgMaxY) / 2;
  const distToMark = distanceTransform(markMask, cropW, cropH);
  const distToText = distanceTransform(textMask, cropW, cropH);

  // Fit a smooth 2D plane + gentle damped curvature purely on the clean background pixels surrounding the foreground.
  let fits: ChannelFits | null = null;
  if (!spec.solidBlack) {
    const samples: Array<{ nx: number; ny: number; r: number; g: number; b: number }> = [];
    for (let y = safePad; y < cropH - safePad; y += 3) {
      for (let x = safePad; x < cropW - safePad; x += 3) {
        const dm = distToMark[y * cropW + x];
        const dt = distToText[y * cropW + x];
        if (dm < SHADOW_KEEP_PX + 2 || dt < TEXT_KEEP_PX + 4) continue;
        if (Math.min(dm, dt) > 75) continue;
        const sx = cropX + x;
        const sy = cropY + y;
        const [r, g, b, a] = at(sx, sy);
        if (a === 255) {
          const nx = (sx - sqCx) / sqHalf;
          const ny = (sy - sqCy) / sqHalf;
          samples.push({ nx, ny, r, g, b });
        }
      }
    }
    const fitChannel = (ch: 'r' | 'g' | 'b') => {
      const k = 6;
      const A = Array.from({ length: k }, () => Array<number>(k).fill(0));
      const B = Array<number>(k).fill(0);
      for (const s of samples) {
        const damp = Math.exp(-0.35 * (s.nx * s.nx + s.ny * s.ny));
        const phi = [1, s.nx, s.ny, s.nx * s.nx * damp, s.nx * s.ny * damp, s.ny * s.ny * damp];
        const v = s[ch];
        for (let i = 0; i < k; i++) {
          B[i] += phi[i] * v;
          for (let j = 0; j < k; j++) A[i][j] += phi[i] * phi[j];
        }
      }
      return solveLinearSystem(A, B);
    };
    fits = { r: fitChannel('r'), g: fitChannel('g'), b: fitChannel('b') };
  }

  // Mask tightly around mark + drop shadow and crisp text so the outer squircle perimeter & vignette are discarded completely.
  const out = Buffer.alloc(cropW * cropH * 4);
  for (let y = 0; y < cropH; y++) {
    for (let x = 0; x < cropW; x++) {
      const [rawR, rawG, rawB, a] = at(cropX + x, cropY + y);
      let r = rawR;
      let g = rawG;
      let b = rawB;
      const dm = distToMark[y * cropW + x];
      const dt = distToText[y * cropW + x];
      const edgeLimit = Math.min(x, cropW - 1 - x, y, cropH - 1 - y);
      const fadeRamp = (d: number, keep: number, end: number) => {
        if (d <= keep) return 1;
        if (d >= end) return 0;
        return 0.5 * (1 + Math.cos((Math.PI * (d - keep)) / (end - keep)));
      };
      const markFadeEnd = Math.min(FADE_END_PX, Math.max(SHADOW_KEEP_PX + 8, edgeLimit - 2));
      const textFadeEnd = Math.min(TEXT_FADE_END_PX, Math.max(TEXT_KEEP_PX + 4, edgeLimit - 2));
      let maskAlpha = Math.max(fadeRamp(dm, SHADOW_KEEP_PX, markFadeEnd), fadeRamp(dt, TEXT_KEEP_PX, textFadeEnd));
      if (edgeLimit <= 2) maskAlpha = 0;

      if (spec.solidBlack) {
        const crush = (v: number) => (v <= 10 ? 0 : v < 26 ? Math.round(((v - 10) / 16) * 26) : v);
        r = crush(r);
        g = crush(g);
        b = crush(b);
      }

      const dst = (y * cropW + x) * 4;
      out[dst] = r;
      out[dst + 1] = g;
      out[dst + 2] = b;
      out[dst + 3] = Math.round((a / 255) * maskAlpha * 255);
    }
  }

  return {
    croppedBuffer: out,
    cropW,
    cropH,
    fgHeight,
    fgCenterX: sqCx - cropX,
    fgCenterY,
    sqHalf,
    sqCenterXInCrop: sqCx - cropX,
    sqCenterYInCrop: sqCy - cropY,
    fits,
  };
}

function buildBackgroundBuffer(art: ProcessedArtwork, size: number, scale: number, left: number, top: number): Buffer {
  const buf = Buffer.alloc(size * size * 4);
  if (!art.fits) {
    for (let i = 3; i < buf.length; i += 4) buf[i] = 255;
    return buf;
  }
  const { r: cR, g: cG, b: cB } = art.fits;
  const evalFit = (c: number[], nx: number, ny: number, damp: number) =>
    c[0] + c[1] * nx + c[2] * ny + (c[3] * nx * nx + c[4] * nx * ny + c[5] * ny * ny) * damp;

  const sqCenterOutX = left + art.sqCenterXInCrop * scale;
  const sqCenterOutY = top + art.sqCenterYInCrop * scale;
  const outHalf = art.sqHalf * scale;

  for (let py = 0; py < size; py++) {
    const ny = (py - sqCenterOutY) / outHalf;
    for (let px = 0; px < size; px++) {
      const nx = (px - sqCenterOutX) / outHalf;
      // Smooth C-infinity falloff outside the interior so corners stay luminous emerald/coral without overshooting.
      const r2 = nx * nx + ny * ny;
      const damp = Math.exp(-0.35 * r2);
      const linScale = 1 / Math.sqrt(1 + 0.18 * r2);
      const lx = nx * linScale;
      const ly = ny * linScale;

      const idx = (py * size + px) * 4;
      buf[idx] = clampByte(evalFit(cR, lx, ly, damp));
      buf[idx + 1] = clampByte(evalFit(cG, lx, ly, damp));
      buf[idx + 2] = clampByte(evalFit(cB, lx, ly, damp));
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

type IconShape = 'squircle' | 'full-bleed';

/** Squircle outline of an `any` icon: used as the alpha mask (opaque inside, transparent corners). */
function squircleMaskSvg(size: number) {
  const rx = Math.round(size * SQUIRCLE_RADIUS * 100) / 100;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${rx}" fill="#fff"/></svg>`);
}

/** A faint light line just inside the squircle edge; reads as a bevel on the dark and coloured grounds alike. */
function hairlineSvg(size: number) {
  const inset = size * HAIRLINE_INSET;
  const rx = Math.max(0, size * SQUIRCLE_RADIUS - inset);
  const w = size * HAIRLINE_WIDTH;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect x="${inset}" y="${inset}" width="${size - 2 * inset}" height="${size - 2 * inset}" rx="${rx}" fill="none" stroke="#ffffff" stroke-opacity="0.16" stroke-width="${w}"/></svg>`,
  );
}

async function renderIcon(art: ProcessedArtwork, size: number, fgShare: number, outPath: string, shape: IconShape = 'full-bleed') {
  const scale = (size * fgShare) / art.fgHeight;
  const scaledW = Math.round(art.cropW * scale);
  const scaledH = Math.round(art.cropH * scale);
  const left = Math.round(size / 2 - art.fgCenterX * scale);
  const top = Math.round(size / 2 - art.fgCenterY * scale);

  const bgBuf = buildBackgroundBuffer(art, size, scale, left, top);
  const fgBuf = await sharp(art.croppedBuffer, { raw: { width: art.cropW, height: art.cropH, channels: 4 } })
    .resize(scaledW, scaledH, { kernel: 'lanczos3' })
    .png()
    .toBuffer();

  // Opaque full-bleed square first (never a transparent pixel).
  const square = await sharp(bgBuf, { raw: { width: size, height: size, channels: 4 } })
    .composite([{ input: fgBuf, left, top }])
    .flatten({ background: '#000000' })
    .png()
    .toBuffer();

  if (shape === 'full-bleed') {
    await sharp(square).png({ compressionLevel: 9 }).toFile(outPath);
  } else {
    // Curved squircle: hairline over the artwork, then the squircle as the alpha channel.
    await sharp(square)
      .composite([{ input: hairlineSvg(size) }])
      .ensureAlpha()
      .composite([{ input: squircleMaskSvg(size), blend: 'dest-in' }])
      .png({ compressionLevel: 9 })
      .toFile(outPath);
  }

  console.log(`  ${path.relative(process.cwd(), outPath)}  ${size}x${size}  ${shape}`);
}

async function renderSvgPng(source: string, size: number, outPath: string) {
  await sharp(Buffer.from(source)).resize(size, size).png({ compressionLevel: 9 }).toFile(outPath);
  console.log(`  ${path.relative(process.cwd(), outPath)}  ${size}x${size}`);
}

async function removeIfExists(filePath: string) {
  try {
    await unlink(filePath);
  } catch {
    // already absent
  }
}

async function buildFaviconAssets(emblemPath: string, appDir: string) {
  const { data, info } = await sharp(emblemPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let minX = info.width;
  let minY = info.height;
  let maxX = 0;
  let maxY = 0;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * 4 + 3] > 10) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  const trimmed = await sharp(emblemPath).extract({ left: minX, top: minY, width: w, height: h }).png().toBuffer();

  const renderTile = async (size: number, fgShare: number, fullBleed: boolean, strokeW = 1, hairlineOpacity = 0.13) => {
    const scale = Math.round(size * fgShare) / Math.max(w, h);
    const targetW = Math.max(1, Math.round(w * scale));
    const targetH = Math.max(1, Math.round(h * scale));
    const rx = +(size * 0.22).toFixed(2);
    const half = strokeW / 2;
    const inner = +(size - strokeW).toFixed(2);
    const innerRx = Math.max(0, +(rx - half).toFixed(2));
    const bgSvg = fullBleed
      ? `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" fill="#FAF8F5"/></svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><defs><clipPath id="sq"><rect width="${size}" height="${size}" rx="${rx}"/></clipPath></defs><g clip-path="url(#sq)"><rect width="${size}" height="${size}" fill="#FAF8F5"/><rect x="${half}" y="${half}" width="${inner}" height="${inner}" rx="${innerRx}" fill="none" stroke="#161615" stroke-opacity="${hairlineOpacity}" stroke-width="${strokeW}"/></g></svg>`;
    const bg = await sharp(Buffer.from(bgSvg)).png().toBuffer();
    const fg = await sharp(trimmed).resize(targetW, targetH, { kernel: 'lanczos3' }).png().toBuffer();
    return sharp(bg)
      .composite([{ input: fg, left: Math.round((size - targetW) / 2), top: Math.round((size - targetH) / 2) }])
      .png({ compressionLevel: 9 })
      .toBuffer();
  };

  const ico16 = await renderTile(16, 0.78, false, 0.75, 0.14);
  const ico32 = await renderTile(32, 0.76, false, 1, 0.14);
  const ico48 = await renderTile(48, 0.74, false, 1.25, 0.13);
  const icon192 = await renderTile(192, 0.72, false, 2.5, 0.13);
  const apple180 = await renderTile(180, 0.7, true);

  // Largest first so Next.js emits sizes="48x48" instead of "16x16" (all three sizes stay embedded).
  const entries = [
    { size: 48, png: ico48 },
    { size: 32, png: ico32 },
    { size: 16, png: ico16 },
  ];
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const dir = Buffer.alloc(16 * entries.length);
  let offset = 6 + dir.length;
  for (let i = 0; i < entries.length; i++) {
    const base = i * 16;
    dir.writeUInt8(entries[i].size, base);
    dir.writeUInt8(entries[i].size, base + 1);
    dir.writeUInt16LE(1, base + 4);
    dir.writeUInt16LE(32, base + 6);
    dir.writeUInt32LE(entries[i].png.length, base + 8);
    dir.writeUInt32LE(offset, base + 12);
    offset += entries[i].png.length;
  }

  await mkdir(appDir, { recursive: true });
  await writeFile(path.join(appDir, 'favicon.ico'), Buffer.concat([header, dir, ...entries.map((e) => e.png)]));
  await writeFile(path.join(appDir, 'icon.png'), icon192);
  await writeFile(path.join(appDir, 'apple-icon.png'), apple180);
  console.log('  src/app/favicon.ico  (16, 32, 48)');
  console.log('  src/app/icon.png  192x192');
  console.log('  src/app/apple-icon.png  180x180');
}

async function main() {
  const root = process.cwd();
  const assetsDir = path.join(root, 'assets', 'app-icons');
  const pub = path.join(root, 'public');
  const icons = path.join(pub, 'icons');
  await mkdir(icons, { recursive: true });

  console.log('Preparing source artworks from assets/app-icons/:');
  const artworks = new Map<IconSpec['key'], ProcessedArtwork>();
  for (const spec of ICONS) {
    artworks.set(spec.key, await prepareArtwork(spec, assetsDir));
  }

  console.log('Writing app icons:');
  const team = artworks.get('team')!;
  const partner = artworks.get('partner')!;
  const admin = artworks.get('admin')!;

  // Team (all internal staff + default staff portal aliases)
  await renderIcon(team, 192, ANY_FG_SHARE, path.join(icons, 'team-192.png'), 'squircle');
  await renderIcon(team, 512, ANY_FG_SHARE, path.join(icons, 'team-512.png'), 'squircle');
  await renderIcon(team, 192, MASKABLE_FG_SHARE, path.join(icons, 'team-maskable-192.png'));
  await renderIcon(team, 512, MASKABLE_FG_SHARE, path.join(icons, 'team-maskable-512.png'));
  await renderIcon(team, 180, APPLE_FG_SHARE, path.join(icons, 'team-apple-180.png'));

  await renderIcon(team, 192, ANY_FG_SHARE, path.join(icons, 'icon-192.png'), 'squircle');
  await renderIcon(team, 512, ANY_FG_SHARE, path.join(icons, 'icon-512.png'), 'squircle');
  await renderIcon(team, 192, MASKABLE_FG_SHARE, path.join(icons, 'icon-maskable-192.png'));
  await renderIcon(team, 512, MASKABLE_FG_SHARE, path.join(icons, 'icon-maskable-512.png'));
  await renderIcon(team, 180, APPLE_FG_SHARE, path.join(icons, 'apple-touch-icon.png'));
  await renderIcon(team, 180, APPLE_FG_SHARE, path.join(pub, 'apple-touch-icon.png'));

  // Partner (external dealers)
  await renderIcon(partner, 192, ANY_FG_SHARE, path.join(icons, 'partner-192.png'), 'squircle');
  await renderIcon(partner, 512, ANY_FG_SHARE, path.join(icons, 'partner-512.png'), 'squircle');
  await renderIcon(partner, 192, MASKABLE_FG_SHARE, path.join(icons, 'partner-maskable-192.png'));
  await renderIcon(partner, 512, MASKABLE_FG_SHARE, path.join(icons, 'partner-maskable-512.png'));
  await renderIcon(partner, 180, APPLE_FG_SHARE, path.join(icons, 'partner-apple-180.png'));

  // Admin (owner portal)
  await renderIcon(admin, 192, ANY_FG_SHARE, path.join(icons, 'admin-192.png'), 'squircle');
  await renderIcon(admin, 512, ANY_FG_SHARE, path.join(icons, 'admin-512.png'), 'squircle');
  await renderIcon(admin, 192, MASKABLE_FG_SHARE, path.join(icons, 'admin-maskable-192.png'));
  await renderIcon(admin, 512, MASKABLE_FG_SHARE, path.join(icons, 'admin-maskable-512.png'));
  await renderIcon(admin, 180, APPLE_FG_SHARE, path.join(icons, 'admin-apple-180.png'));

  // Browser tab / favicon set built from the real INDFURN emblem (never the legacy IF monogram).
  await buildFaviconAssets(path.join(icons, 'qr-emblem-indfurn.png'), path.join(root, 'src', 'app'));
  await removeIfExists(path.join(pub, 'icon.svg'));

  await buildBadge(path.join(icons, 'qr-emblem-indfurn.png'), path.join(icons, 'badge-96.png'));

  // Preserved legacy asset (the old QR center mark).
  const markSvg = legacyMonogramSvg();
  await renderSvgPng(markSvg, 192, path.join(icons, 'qr-mark.png'));

  // Remove obsolete legacy icon filenames replaced by the 3-app set.
  for (const stale of ['owner-192.png', 'owner-512.png', 'owner-maskable-512.png', 'owner-apple-touch-icon.png', 'team-apple-touch-icon.png', 'partner-apple-touch-icon.png', 'maskable-512.png']) {
    await removeIfExists(path.join(icons, stale));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
