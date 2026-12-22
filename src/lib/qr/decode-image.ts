// Reads a QR (or ID card barcode) out of a picture the person picked: a photo, or a whole phone screenshot with a small
// code somewhere in it. Everything happens on this device; the picture is never uploaded or kept.
import { loadZXing, nativeFormats, toLuma, type LumaDecoder, type ScanKind } from './zxing';

export type Region = { x: number; y: number; w: number; h: number };
export type Pass = Region & { outW: number; outH: number; contrast: boolean };

const MAX_SIDE = 1400;
/**
 * The bundled ZXing misreads long QR codes whose modules are large in pixels (it locks onto a wrong alignment pattern), so
 * the same pixels are tried at several sizes. scripts/check-qr-decode.ts holds that to account.
 */
export const SCALES = [1, 0.7, 0.5, 0.35] as const;
/** Tile size as a share of each side. 0.65 makes neighbours overlap by 30%, so a code on a seam is whole in one of them. */
const TILE = 0.65;

function sized(r: Region, scale: number, contrast: boolean): Pass {
  const fit = Math.min(1, MAX_SIDE / Math.max(r.w, r.h)) * scale;
  return { ...r, outW: Math.max(1, Math.round(r.w * fit)), outH: Math.max(1, Math.round(r.h * fit)), contrast };
}

/**
 * What to try, cheapest first: the whole picture, then overlapping quadrants and the centre (the screenshot rescue), thirds
 * of a tall picture, and finally high-contrast grey for a dim or washed-out code. Each at several sizes (SCALES).
 */
export function planPasses(width: number, height: number): Pass[] {
  const whole: Region = { x: 0, y: 0, w: width, h: height };
  const w = Math.round(width * TILE);
  const h = Math.round(height * TILE);
  const tiles: Region[] = [
    { x: 0, y: 0, w, h },
    { x: width - w, y: 0, w, h },
    { x: 0, y: height - h, w, h },
    { x: width - w, y: height - h, w, h },
    { x: Math.round((width - w) / 2), y: Math.round((height - h) / 2), w, h },
  ];
  if (height > width * 1.5) {
    const band = Math.min(height, width);
    for (const y of [0, (height - band) / 2, height - band]) tiles.push({ x: 0, y: Math.round(y), w: width, h: band });
  }
  const passes: Pass[] = SCALES.map((s) => sized(whole, s, false));
  for (const s of SCALES) passes.push(...tiles.map((r) => sized(r, s, false)));
  for (const s of [SCALES[0], SCALES[2]]) passes.push(...[whole, ...tiles].map((r) => sized(r, s, true)));
  return passes;
}

/** Grey levels stretched between the darkest and lightest 2%, so a faint code becomes black on white. */
export function boostContrast(luma: Uint8ClampedArray): Uint8ClampedArray {
  const seen = new Uint32Array(256);
  for (const v of luma) seen[v]++;
  const cut = luma.length * 0.02;
  let low = 0;
  let high = 255;
  for (let n = 0; low < 255 && (n += seen[low]) < cut; low++);
  for (let n = 0; high > 0 && (n += seen[high]) < cut; high--);
  const span = Math.max(1, high - low);
  const out = new Uint8ClampedArray(luma.length);
  for (let i = 0; i < luma.length; i++) out[i] = ((luma[i] - low) * 255) / span;
  return out;
}

/** Runs the passes over any source of pixels (a canvas in the browser, sharp in the check script). */
export async function scanPasses(width: number, height: number, render: (pass: Pass) => Promise<Uint8ClampedArray | Uint8Array>, decode: LumaDecoder): Promise<string | null> {
  for (const pass of planPasses(width, height)) {
    const luma = toLuma(await render(pass), pass.outW, pass.outH);
    const text = decode(pass.contrast ? boostContrast(luma) : luma, pass.outW, pass.outH);
    if (text) return text;
    await new Promise((r) => setTimeout(r, 0)); // let the spinner paint between passes
  }
  return null;
}

type NativeDetector = { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> };
type NativeDetectorClass = { new (options: { formats: string[] }): NativeDetector; getSupportedFormats?: () => Promise<string[]> };

/** The browser's own reader where it has one for QR codes (Android Chrome, desktop Chrome on some systems), else null. */
export async function nativeDetector(kind: ScanKind): Promise<NativeDetector | null> {
  const Detector = (globalThis as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
  if (!Detector?.getSupportedFormats) return null;
  try {
    const supported = await Detector.getSupportedFormats();
    if (!supported.includes('qr_code')) return null;
    return new Detector({ formats: nativeFormats(kind).filter((f) => supported.includes(f)) });
  } catch {
    return null;
  }
}

/** The picture, upright (EXIF orientation applied). `close` frees it. Throws when the file is not a readable image. */
async function openImage(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
  } catch {
    // Older Safari, and formats createImageBitmap refuses: an <img> draws upright by itself.
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

/** The code's text, or null when the picture holds none. Throws when the file cannot be opened as a picture. */
export async function decodeImageFile(file: Blob, kind: ScanKind): Promise<string | null> {
  const image = await openImage(file);
  const canvas = document.createElement('canvas');
  try {
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context || !image.width || !image.height) return null;

    const native = await nativeDetector(kind);
    if (native) {
      try {
        const [hit] = await native.detect(image.source);
        if (hit?.rawValue) return hit.rawValue;
      } catch {
        /* fall through to ZXing */
      }
    }

    const render = async (p: Pass) => {
      canvas.width = p.outW;
      canvas.height = p.outH;
      context.fillStyle = '#fff';
      context.fillRect(0, 0, p.outW, p.outH);
      context.drawImage(image.source, p.x, p.y, p.w, p.h, 0, 0, p.outW, p.outH);
      return context.getImageData(0, 0, p.outW, p.outH).data;
    };
    return await scanPasses(image.width, image.height, render, await loadZXing(kind, true));
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    image.close();
  }
}
