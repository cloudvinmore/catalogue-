/**
 * Code 128 (set B) as plain numbers, for the barcode on the staff pass (`StaffBarcode`, drawn as SVG). No dependency and no canvas:
 * a Staff ID is upper-case letters, digits and "-", all inside set B. Client and server safe, deterministic (same text, same bars).
 * The printed card's PDF barcode still comes from jsbarcode (`barcodeDataUrl`); this one only has to look and scan the same.
 */

/** The 107 Code 128 symbols: widths of bar, space, bar, space, bar, space (the stop symbol has a seventh, a final bar). */
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
] as const;

const START_B = 104;
const STOP = 106;

/** Whether `text` can be written in set B (printable ASCII, space to "~"), and is not empty. */
export function canCode128(text: string): boolean {
  return text.length > 0 && [...text].every((ch) => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) <= 126);
}

/**
 * The bars of `text`, as widths in modules, starting with a bar: [bar, space, bar, space, ...]. Does not include the quiet
 * zone (the caller adds 10 modules of margin each side). Throws on text set B cannot hold.
 */
export function code128Widths(text: string): number[] {
  if (!canCode128(text)) throw new Error('Code 128 set B holds printable ASCII only.');
  const values = [START_B, ...[...text].map((ch) => ch.charCodeAt(0) - 32)];
  const check = values.reduce((sum, v, i) => sum + v * (i === 0 ? 1 : i), 0) % 103;
  return [...values, check, STOP].flatMap((v) => [...PATTERNS[v]].map(Number));
}

/** Total width in modules of `code128Widths` output. 11 per symbol, 13 for the stop. */
export const widthOf = (widths: number[]): number => widths.reduce((a, b) => a + b, 0);
