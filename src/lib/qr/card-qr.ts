import type { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import { namedEntity } from '@/lib/entities';

/**
 * The Staff ID QR: error correction H, round dot modules, rounded-square finder eyes and the company emblem in a white
 * circle in the middle. One geometry, in module units, for every place a staff card QR is drawn: an SVG path ("Show my
 * card", canvas pictures) and jsPDF vectors (printed card, lookbook). Client and server safe.
 *
 * Tuned for a 22 to 26 mm code on a PVC card. After changing a number here, decode the result again at 200px and at a
 * blurred 150px: the dot size and the badge are what small prints are sensitive to.
 */

/** White modules on each side, part of the picture. */
export const CARD_QR_QUIET = 4;
/** Dot diameter as a share of a module. */
const DOT = 0.88;
/** White circle's diameter as a share of the code's width. */
const BADGE_SHARE = 0.22;
/** Extra clearance around the circle: a module whose cell comes this close is left out whole, so no dot is cut. */
const BADGE_CLEARANCE = 0.4;
/** The emblem's picture is square; its side as a share of the circle's diameter. */
const EMBLEM_SHARE = 0.74;
/** Below version 3 the code is too small to give up its middle. */
const MIN_MODULES_FOR_BADGE = 29;

const FINDER_RADIUS = 2;
const FINDER_HOLE_RADIUS = 1;
const FINDER_CORE_RADIUS = 0.9;
/** Alignment patterns (5 × 5) are solid like the eyes: as loose dots some decoders cannot find them in a large, sharp picture. */
const ALIGN_RADIUS = 1.2;
const ALIGN_HOLE_RADIUS = 0.6;
const ALIGN_CORE_RADIUS = 0.3;

/** Centre coordinates of a version's alignment patterns along one axis (ISO/IEC 18004, annex E). */
function alignmentAxis(version: number): number[] {
  if (version < 2) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const axis = [6];
  for (let at = version * 4 + 10; axis.length < count; at -= step) axis.splice(1, 0, at);
  return axis;
}

const INDFURN_EMBLEM = '/icons/qr-emblem-indfurn.png';
/** Drop a square transparent PNG (black ink, 512 × 512) at public/icons/qr-emblem-vinmore.png and Vinmore cards use it. */
const VINMORE_EMBLEM = '/icons/qr-emblem-vinmore.png';

export type CardQr = {
  /** Modules along one side, without the quiet zone. */
  size: number;
  /** Everything dark as one SVG path, origin at the code's top-left module. Fill with the even-odd rule. */
  path: string;
  dots: { col: number; row: number }[];
  /** Top-left module of each finder eye. */
  finders: { col: number; row: number }[];
  /** Top-left module of each alignment pattern (those under the badge are left out). */
  alignments: { col: number; row: number }[];
  /** The white circle and the emblem's square inside it. Null when the code is too small for one. */
  badge: { centre: number; radius: number; emblem: { at: number; side: number } } | null;
  /** Emblem pictures to try, in order: the company's own, then INDFURN's. Paths under public/. */
  emblems: string[];
};

const n = (value: number) => Math.round(value * 1000) / 1000;

function roundedSquare(x: number, y: number, side: number, r: number): string {
  const line = n(side - 2 * r);
  const a = `a${r} ${r} 0 0 1`;
  return `M${n(x + r)} ${y}h${line}${a} ${r} ${r}v${line}${a} ${-r} ${r}h${-line}${a} ${-r} ${-r}v${-line}${a} ${r} ${-r}z`;
}

export function cardQr(text: string, organisation?: string | null): CardQr {
  const { modules, version } = QRCode.create(text, { errorCorrectionLevel: 'H' });
  const size = modules.size;

  const centre = size / 2;
  const radius = (size * BADGE_SHARE) / 2;
  const side = 2 * radius * EMBLEM_SHARE;
  const badge = size >= MIN_MODULES_FOR_BADGE ? { centre, radius, emblem: { at: centre - side / 2, side } } : null;
  const underBadge = (col: number, row: number) => {
    if (!badge) return false;
    // Distance from the centre to the nearest point of the module's cell.
    const dx = Math.max(col - centre, 0, centre - (col + 1));
    const dy = Math.max(row - centre, 0, centre - (row + 1));
    return Math.hypot(dx, dy) < radius + BADGE_CLEARANCE;
  };

  const finders = [
    { col: 0, row: 0 },
    { col: size - 7, row: 0 },
    { col: 0, row: size - 7 },
  ];
  const inFinder = (col: number, row: number) => finders.some((f) => col >= f.col && col < f.col + 7 && row >= f.row && row < f.row + 7);

  const axis = alignmentAxis(version);
  const last = axis.length - 1;
  const alignments: CardQr['alignments'] = [];
  axis.forEach((y, i) =>
    axis.forEach((x, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return; // a finder eye is there
      const at = { col: x - 2, row: y - 2 };
      for (let row = at.row; row < at.row + 5; row++) for (let col = at.col; col < at.col + 5; col++) if (underBadge(col, row)) return;
      alignments.push(at);
    }),
  );
  const inAlignment = (col: number, row: number) => alignments.some((a) => col >= a.col && col < a.col + 5 && row >= a.row && row < a.row + 5);

  let path = '';
  for (const a of alignments) {
    path += roundedSquare(a.col, a.row, 5, ALIGN_RADIUS) + roundedSquare(a.col + 1, a.row + 1, 3, ALIGN_HOLE_RADIUS) + roundedSquare(a.col + 2, a.row + 2, 1, ALIGN_CORE_RADIUS);
  }
  for (const f of finders) {
    path += roundedSquare(f.col, f.row, 7, FINDER_RADIUS) + roundedSquare(f.col + 1, f.row + 1, 5, FINDER_HOLE_RADIUS) + roundedSquare(f.col + 2, f.row + 2, 3, FINDER_CORE_RADIUS);
  }
  const dots: CardQr['dots'] = [];
  const r = DOT / 2;
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (!modules.get(row, col) || inFinder(col, row) || inAlignment(col, row) || underBadge(col, row)) continue;
      dots.push({ col, row });
      path += `M${n(col + 0.5 - r)} ${row + 0.5}a${r} ${r} 0 1 0 ${DOT} 0a${r} ${r} 0 1 0 ${-DOT} 0z`;
    }
  }

  const emblems = namedEntity(organisation)?.value === 'Vinmore' ? [VINMORE_EMBLEM, INDFURN_EMBLEM] : [INDFURN_EMBLEM];
  return { size, path, dots, finders, alignments, badge, emblems };
}

/**
 * Draws the code as vectors into a jsPDF page (unit mm), quiet zone included, in a square of `side` at (x, y). `emblem` is
 * the loaded picture of the first of `qr.emblems` that exists; with null the white circle stays empty, which still scans.
 */
export function drawCardQrPdf(doc: jsPDF, qr: CardQr, x: number, y: number, side: number, emblem: string | Uint8Array | null): void {
  const m = side / (qr.size + 2 * CARD_QR_QUIET);
  const left = x + CARD_QR_QUIET * m;
  const top = y + CARD_QR_QUIET * m;
  const square = (col: number, row: number, modules: number, r: number) => doc.roundedRect(left + col * m, top + row * m, modules * m, modules * m, r * m, r * m, 'F');

  doc.setFillColor(255, 255, 255);
  doc.rect(x, y, side, side, 'F');
  for (const f of qr.finders) {
    doc.setFillColor(0, 0, 0);
    square(f.col, f.row, 7, FINDER_RADIUS);
    doc.setFillColor(255, 255, 255);
    square(f.col + 1, f.row + 1, 5, FINDER_HOLE_RADIUS);
    doc.setFillColor(0, 0, 0);
    square(f.col + 2, f.row + 2, 3, FINDER_CORE_RADIUS);
  }
  for (const a of qr.alignments) {
    doc.setFillColor(0, 0, 0);
    square(a.col, a.row, 5, ALIGN_RADIUS);
    doc.setFillColor(255, 255, 255);
    square(a.col + 1, a.row + 1, 3, ALIGN_HOLE_RADIUS);
    doc.setFillColor(0, 0, 0);
    square(a.col + 2, a.row + 2, 1, ALIGN_CORE_RADIUS);
  }
  doc.setFillColor(0, 0, 0);
  for (const d of qr.dots) doc.circle(left + (d.col + 0.5) * m, top + (d.row + 0.5) * m, (DOT / 2) * m, 'F');
  if (qr.badge && emblem) {
    const { at, side: emblemSide } = qr.badge.emblem;
    doc.addImage(emblem, 'PNG', left + at * m, top + at * m, emblemSide * m, emblemSide * m);
  }
}
