import type { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import { namedEntity } from '@/lib/entities';

/**
 * The Staff ID QR: round dot modules and rounded-square finder eyes in two styles. One geometry, in module units, for every
 * place a staff card QR is drawn: an SVG path ("Show my card", Designer Pack, canvas pictures) and jsPDF vectors (printed
 * card, lookbook). Client and server safe.
 *
 *   - `'logo'`  (default): error correction H (Version 6, 41 × 41 for the 79-char permanent link), white center circle with
 *                          the company emblem (INDFURN for INDFURN; `qr-emblem-vinmore.png` for Vinmore, never falling back).
 *   - `'plain'`:           error correction M (Version 4, 33 × 33 for the same 79-char link — ~24% larger modules), no center
 *                          cutout or badge, maximum contrast and scan durability over 5–6+ years of physical PVC wear.
 *
 * A card link is encoded as HTTPS://<HOST>/I/<TOKEN> (see `cardQrPayload`): upper case fits QR alphanumeric mode, which needs
 * a smaller grid than the same link in byte mode, so the dots print bigger.
 *
 * Tuned for a small print on a PVC card. After changing a number here, decode a few hundred different tokens again with ZXing,
 * at full res, at 180px blurred, and at CR80 300 dpi PDF: one link passing proves little, the dot pattern differs per person.
 */

export type CardQrStyle = 'logo' | 'plain';

export const CARD_QR_STYLE_OPTIONS: readonly {
  value: CardQrStyle;
  label: string;
  shortLabel: string;
  detail: string;
}[] = [
  {
    value: 'logo',
    label: 'With company logo',
    shortLabel: 'With logo',
    detail: 'V6 · ECC H (30% recovery) · 41 × 41 modules',
  },
  {
    value: 'plain',
    label: 'No logo · Cleaner & larger dots',
    shortLabel: 'No logo',
    detail: 'V4 · ECC M (15% recovery) · 33 × 33 modules (~24% larger dots)',
  },
] as const;

/** White modules on each side, part of the picture. */
export const CARD_QR_QUIET = 4;
/** Dot diameter as a share of a module in logo mode (ECC H). */
const DOT = 0.91;
/** Dot diameter as a share of a module in plain mode (ECC M, crisp separation with bold ink coverage). */
const PLAIN_DOT = 0.9;
/** White circle's diameter as a share of the code's width. */
const BADGE_SHARE = 0.36;
/** Extra clearance around the circle: a module whose cell comes this close is left out whole, so no dot is cut. */
const BADGE_CLEARANCE = 0.4;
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

/**
 * An emblem is a square transparent PNG. `cx`, `cy` is the point of the picture that goes on the badge's centre and `span`
 * is what is scaled to `fill` of the badge's diameter, all as shares of the picture's side.
 */
type EmblemArt = { src: string; cx: number; cy: number; span: number; fill: number };

/**
 * Centred on the smallest circle that holds all of its ink (measured from the PNG), not on its bounding box: the petals are
 * lopsided, and box centring leaves the top tip at the rim with empty space opposite. Measure again if the PNG changes.
 */
const INDFURN_EMBLEM: EmblemArt = { src: '/icons/qr-emblem-indfurn.png', cx: 0.6126, cy: 0.5007, span: 1.06, fill: 0.92 };
/**
 * Drop a square transparent PNG (black ink, 512 × 512) at public/icons/qr-emblem-vinmore.png and Vinmore cards use it, plainly
 * centred with its side at 85% of the badge. Keep a logo's corners empty, or they will reach past the white circle.
 */
const VINMORE_EMBLEM: EmblemArt = { src: '/icons/qr-emblem-vinmore.png', cx: 0.5, cy: 0.5, span: 1, fill: 0.85 };

/** An emblem picture (a path under public/) and the square it is drawn in, in module units. */
export type CardQrEmblem = { src: string; x: number; y: number; side: number };

const CARD_LINK_RE = /^(https?:\/\/[^\s/?#@]+)\/(?:id|I)\/([0-9a-f]{48})$/i;
const ALPHANUMERIC_RE = /^[0-9A-Z $%*+\-./:]+$/;

/** What the QR holds for `text`: a card link in its upper-case /I/ form, anything else (a Staff ID) as it is. */
export function cardQrPayload(text: string): string {
  const link = CARD_LINK_RE.exec(text);
  return link ? `${link[1].toUpperCase()}/I/${link[2].toUpperCase()}` : text;
}

export type CardQr = {
  /** Selected visual/ECC style (`'logo'` = V6-H with center badge, `'plain'` = V4-M without badge). */
  style: CardQrStyle;
  /** Error correction level used ('H' for logo, 'M' for plain). */
  ecc: 'M' | 'H';
  /** QR version chosen by the encoder (e.g. 6 for logo, 4 for plain on the 79-char permanent link). */
  version: number;
  /** Dot diameter as a share of a module. */
  dot: number;
  /** Modules along one side, without the quiet zone. */
  size: number;
  /** Everything dark as one SVG path, origin at the code's top-left module. Fill with the even-odd rule. */
  path: string;
  dots: { col: number; row: number }[];
  /** Top-left module of each finder eye. */
  finders: { col: number; row: number }[];
  /** Top-left module of each alignment pattern (those under the badge are left out). */
  alignments: { col: number; row: number }[];
  /** The white circle in the middle. Null in plain mode or when the code is too small for one. */
  badge: { centre: number; radius: number } | null;
  /** Emblem pictures to try, in order: the company's own, with its own placement. Empty without a badge. */
  emblems: CardQrEmblem[];
};

const n = (value: number) => Math.round(value * 1000) / 1000;

function roundedSquare(x: number, y: number, side: number, r: number): string {
  const line = n(side - 2 * r);
  const a = `a${r} ${r} 0 0 1`;
  return `M${n(x + r)} ${y}h${line}${a} ${r} ${r}v${line}${a} ${-r} ${r}h${-line}${a} ${-r} ${-r}v${-line}${a} ${r} ${-r}z`;
}

export function cardQr(text: string, organisation?: string | null, opts?: { style?: CardQrStyle }): CardQr {
  const style: CardQrStyle = opts?.style === 'plain' ? 'plain' : 'logo';
  const ecc: 'M' | 'H' = style === 'plain' ? 'M' : 'H';
  const dot = style === 'plain' ? PLAIN_DOT : DOT;
  const data = cardQrPayload(text);
  // Named rather than left to the encoder, which may otherwise split the text into mixed segments.
  const { modules, version } = QRCode.create(ALPHANUMERIC_RE.test(data) ? [{ data, mode: 'alphanumeric' }] : data, { errorCorrectionLevel: ecc });
  const size = modules.size;

  const centre = size / 2;
  const radius = (size * BADGE_SHARE) / 2;
  const badge = style === 'logo' && size >= MIN_MODULES_FOR_BADGE ? { centre, radius } : null;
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
  const r = n(dot / 2);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (!modules.get(row, col) || inFinder(col, row) || inAlignment(col, row) || underBadge(col, row)) continue;
      dots.push({ col, row });
      path += `M${n(col + 0.5 - r)} ${row + 0.5}a${r} ${r} 0 1 0 ${n(2 * r)} 0a${r} ${r} 0 1 0 ${n(-2 * r)} 0z`;
    }
  }

  // Never silently stamp the INDFURN emblem onto Vinmore cards while qr-emblem-vinmore.png is missing:
  // leave the white center circle clean and empty instead so cards remain brand-accurate and scannable.
  const art = namedEntity(organisation)?.value === 'Vinmore' ? [VINMORE_EMBLEM] : [INDFURN_EMBLEM];
  const emblems = badge
    ? art.map(({ src, cx, cy, span, fill }) => {
        const side = (2 * radius * fill) / span;
        return { src, x: centre - side * cx, y: centre - side * cy, side };
      })
    : [];
  return { style, ecc, version, dot, size, path, dots, finders, alignments, badge, emblems };
}

/**
 * Draws the code as vectors into a jsPDF page (unit mm), quiet zone included, in a square of `side` at (x, y). `emblem` is
 * the first of `qr.emblems` that exists, with its loaded picture; with null (or plain mode) no emblem is drawn.
 */
export function drawCardQrPdf(doc: jsPDF, qr: CardQr, x: number, y: number, side: number, emblem: (CardQrEmblem & { picture: string | Uint8Array }) | null): void {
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
  for (const d of qr.dots) doc.circle(left + (d.col + 0.5) * m, top + (d.row + 0.5) * m, (qr.dot / 2) * m, 'F');
  if (emblem && qr.badge) doc.addImage(emblem.picture, 'PNG', left + emblem.x * m, top + emblem.y * m, emblem.side * m, emblem.side * m);
}

/**
 * Builds a standalone vector SVG of the Staff ID QR (4-module quiet zone included, crisp at any print size).
 * When `emblem` is provided (data URL PNG) in logo mode, it is embedded inside the SVG so CorelDRAW / Illustrator /
 * Photoshop open the file self-contained with zero broken external links.
 */
export function cardQrSvg(qr: CardQr, emblem: (CardQrEmblem & { picture: string }) | null, opts?: { title?: string }): string {
  const total = qr.size + 2 * CARD_QR_QUIET;
  const esc = (v: string) => v.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[ch] ?? ch);
  const title = opts?.title ? `<title>${esc(opts.title)}</title>` : '';
  const image = emblem && qr.badge
    ? `<image href="${emblem.picture}" x="${n(emblem.x)}" y="${n(emblem.y)}" width="${n(emblem.side)}" height="${n(emblem.side)}" preserveAspectRatio="xMidYMid meet"/>`
    : '';
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${total * 20}" height="${total * 20}" shape-rendering="geometricPrecision">`,
    title,
    `<rect x="0" y="0" width="${total}" height="${total}" fill="#FFFFFF"/>`,
    `<g transform="translate(${CARD_QR_QUIET},${CARD_QR_QUIET})">`,
    `<path d="${qr.path}" fill="#000000" fill-rule="evenodd"/>`,
    image,
    `</g>`,
    `</svg>`,
  ].join('');
}
