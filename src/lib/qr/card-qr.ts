import QRCode from 'qrcode';

/**
 * Geometry of a staff card QR: error correction H with a white window in the middle for the INDFURN mark. One description for
 * the printed card (canvas) and "Show my card" (SVG), in module units. H recovers about 30% of the code; the window takes
 * 6 to 9% of it, so a scuffed card still has most of that margin left.
 */
export const CARD_QR_LOGO_SRC = '/icons/icon-192.png';

/** Side of the white window as a share of the code's side (area = its square, well under the 20% ceiling). */
const WINDOW_SHARE = 0.27;
/** Below version 3 the code is too small to give up its middle. */
const MIN_MODULES_FOR_LOGO = 29;

export type CardQr = {
  /** Modules along one side, without the quiet zone. */
  size: number;
  /** The dark modules as an SVG path, origin at the code's top-left module. Modules under the window are left out. */
  path: string;
  isDark: (col: number, row: number) => boolean;
  /** Where the mark goes, with one white module around it. Null when the code is too small for one. */
  logo: { at: number; side: number } | null;
};

export function cardQr(text: string): CardQr {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'H' });
  const size = modules.size;
  // Odd, like the code itself, so the window sits on whole modules and is exactly centred.
  const window = 2 * Math.round((size * WINDOW_SHARE - 1) / 2) + 1;
  const start = (size - window) / 2;
  const logo = size >= MIN_MODULES_FOR_LOGO ? { at: start + 1, side: window - 2 } : null;
  const inWindow = (col: number, row: number) => logo !== null && col >= start && col < start + window && row >= start && row < start + window;
  const isDark = (col: number, row: number) => !inWindow(col, row) && Boolean(modules.get(row, col));
  let path = '';
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) if (isDark(col, row)) path += `M${col} ${row}h1v1h-1z`;
  }
  return { size, path, isDark, logo };
}
