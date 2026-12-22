// The ZXing build that ships inside html5-qrcode (already a dependency): bundled by us, never loaded from a CDN, no WASM,
// no eval. One decoder for the live camera, uploaded photos and scripts/check-qr-decode.ts.

/** 'qr' = QR stickers and links only. 'id' = staff ID cards: QR plus the common 1D barcodes. */
export type ScanKind = 'qr' | 'id';

const ONE_D = ['CODE_128', 'CODE_39', 'CODE_93', 'CODABAR', 'EAN_13', 'EAN_8', 'ITF'] as const;
const formatNames = (kind: ScanKind) => (kind === 'id' ? ['QR_CODE', ...ONE_D] : ['QR_CODE']);

/** The same formats in the browser's BarcodeDetector spelling. */
export const nativeFormats = (kind: ScanKind) => formatNames(kind).map((f) => f.toLowerCase());

/** The part of ZXing used here (the package types only declare a few other classes). */
type ZXingApi = {
  BarcodeFormat: Record<string, number>;
  DecodeHintType: { POSSIBLE_FORMATS: number; TRY_HARDER: number };
  /** The last four arguments are not optional in practice: without them rows are read at NaN offsets. */
  RGBLuminanceSource: new (luma: Uint8ClampedArray, width: number, height: number, dataWidth: number, dataHeight: number, left: number, top: number) => unknown;
  HybridBinarizer: new (source: unknown) => unknown;
  BinaryBitmap: new (binarizer: unknown) => unknown;
  MultiFormatReader: new () => { decode(bitmap: unknown, hints: Map<number, unknown>): { text: string } };
};

/** RGBA pixels to the one byte per pixel ZXing reads. Transparent pixels count as white paper. */
export function toLuma(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Uint8ClampedArray {
  const luma = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
    const v = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    const a = rgba[p + 3];
    luma[i] = a === 255 ? v : (v * a + 255 * (255 - a)) / 255;
  }
  return luma;
}

export type LumaDecoder = (luma: Uint8ClampedArray, width: number, height: number) => string | null;

export async function loadZXing(kind: ScanKind, tryHarder: boolean): Promise<LumaDecoder> {
  const mod = (await import('html5-qrcode/third_party/zxing-js.umd')) as unknown as ZXingApi & { default?: ZXingApi };
  const Z = mod.RGBLuminanceSource ? mod : mod.default!;
  const hints = new Map<number, unknown>([[Z.DecodeHintType.POSSIBLE_FORMATS, formatNames(kind).map((f) => Z.BarcodeFormat[f])]]);
  if (tryHarder) hints.set(Z.DecodeHintType.TRY_HARDER, true);
  const reader = new Z.MultiFormatReader();
  return (luma, width, height) => {
    try {
      return reader.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.RGBLuminanceSource(luma, width, height, width, height, 0, 0))), hints).text || null;
    } catch {
      return null; // nothing found in this picture
    }
  };
}
