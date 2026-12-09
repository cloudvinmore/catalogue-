'use client';

import type { TentFacts } from '@/lib/qr/label-info';

/**
 * Expo tent cards (client-side jsPDF + qrcode, like the stickers). One card per page, prices NEVER printed:
 * the only inputs are `TentFacts` (price-free views) and the QR value.
 *   A5_TENT  A5 landscape, the same face twice; the top face is turned 180° so both read upright when the card is folded
 *   A6_FLAT  A6 portrait, for acrylic table stands
 * Model names use the embedded Cormorant Garamond (SIL OFL, src/lib/pdf/fonts); labels stay helvetica.
 */
export const TENT_FORMATS = {
  A5_TENT: { label: 'A5 fold tent · A5 landscape, folds in half', w: 210, h: 148 },
  A6_FLAT: { label: 'A6 flat card · for acrylic stands', w: 105, h: 148 },
} as const;
export type TentFormat = keyof typeof TENT_FORMATS;

export type TentCard = Pick<TentFacts, 'sku' | 'name' | 'brand' | 'subBrand' | 'colours' | 'specLines'> & {
  /** What the QR encodes (the WhatsApp link, or the staff `/p/<SKU>` link). */
  qr: string;
};

type Doc = InstanceType<(typeof import('jspdf'))['jsPDF']>;
type Palette = { primary: string; ink: string; muted: string; line: string; gold: string };

// DESIGN.md palettes: VESLA terracotta, Wonderwud emerald, General stone. Print values are the same hex as the screen tokens.
const PALETTE: Record<string, Palette> = {
  WESTLA: { primary: '#B03F1F', ink: '#23150F', muted: '#6A544A', line: '#D3BFB1', gold: '#B07A4A' },
  WONDERWOOD: { primary: '#163C2B', ink: '#121D17', muted: '#4D5C53', line: '#C2C8B8', gold: '#C48A3A' },
  GENERAL: { primary: '#1C1917', ink: '#1A1714', muted: '#625B52', line: '#C9C1B3', gold: '#B88746' },
};

const FONT = 'CormorantGaramond';
const PT = 0.3528; // mm per point
const MAX_DOTS = 6;

async function loadSerif(doc: Doc): Promise<boolean> {
  try {
    const res = await fetch(new URL('../pdf/fonts/CormorantGaramond-SemiBold.ttf', import.meta.url));
    if (!res.ok) return false;
    const bytes = new Uint8Array(await res.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    doc.addFileToVFS('CormorantGaramond-SemiBold.ttf', btoa(bin));
    doc.addFont('CormorantGaramond-SemiBold.ttf', FONT, 'normal');
    return true;
  } catch {
    return false; // falls back to the built-in Times
  }
}

/** The QR turned 180° (for the tent's top face), as a PNG data URL. */
async function rotate180(dataUrl: string): Promise<string> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext('2d');
  if (!g) return dataUrl;
  g.translate(c.width, c.height);
  g.rotate(Math.PI);
  g.drawImage(img, 0, 0);
  return c.toDataURL('image/png');
}

/** Draws one face in its own coordinates (0,0 top-left, W × H); `flip` turns it 180° inside its slot at page offset `oy`. */
class Face {
  constructor(
    private doc: Doc,
    private W: number,
    private H: number,
    private oy: number,
    private flip: boolean,
    private serif: boolean,
  ) {}

  private pt(x: number, y: number): [number, number] {
    return this.flip ? [this.W - x, this.oy + this.H - y] : [x, this.oy + y];
  }

  /** Text starting at (x, y) baseline, left aligned, or centred on x. */
  text(s: string, x: number, y: number, opts: { center?: boolean } = {}) {
    const w = this.doc.getTextWidth(s);
    const sx = opts.center ? x - w / 2 : x;
    const [px, py] = this.pt(sx, y);
    this.doc.text(s, px, py, this.flip ? { angle: 180 } : undefined);
  }

  /** Spaced capitals, one glyph at a time (jsPDF char spacing is unreliable across viewers). */
  spaced(s: string, x: number, y: number, gap: number, opts: { center?: boolean } = {}) {
    const chars = [...s];
    const total = chars.reduce((n, ch) => n + this.doc.getTextWidth(ch), 0) + gap * (chars.length - 1);
    let cx = opts.center ? x - total / 2 : x;
    for (const ch of chars) {
      this.text(ch, cx, y);
      cx += this.doc.getTextWidth(ch) + gap;
    }
  }

  line(x1: number, y1: number, x2: number, y2: number) {
    const [a, b] = this.pt(x1, y1);
    const [c, d] = this.pt(x2, y2);
    this.doc.line(a, b, c, d);
  }

  circle(x: number, y: number, r: number, style: 'FD' | 'F' | 'S') {
    const [px, py] = this.pt(x, y);
    this.doc.circle(px, py, r, style);
  }

  image(url: string, x: number, y: number, size: number) {
    const [px, py] = this.pt(x + size, y + size); // top-left of the box after mapping
    this.doc.addImage(url, 'PNG', this.flip ? px : x, this.flip ? py : this.oy + y, size, size);
  }

  setSerif(size: number) {
    this.doc.setFont(this.serif ? FONT : 'times', 'normal');
    this.doc.setFontSize(size);
  }
}

function hex(doc: Doc, kind: 'text' | 'draw' | 'fill', value: string) {
  const n = parseInt(value.replace('#', ''), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  if (kind === 'text') doc.setTextColor(r, g, b);
  else if (kind === 'draw') doc.setDrawColor(r, g, b);
  else doc.setFillColor(r, g, b);
}

function brandMark(card: TentCard) {
  return card.brand === 'WESTLA' ? 'VESLA' : card.brand === 'WONDERWOOD' ? 'Wonderwud' : 'General';
}

function drawFace(doc: Doc, face: Face, card: TentCard, qrUrl: string, caption: string, W: number, H: number) {
  const pal = PALETTE[card.brand] ?? PALETTE.GENERAL;
  const landscape = W > H;
  const m = landscape ? 10 : 9;
  const qrSize = landscape ? 38 : 40;
  // Text block: left column in landscape, full width and centred in portrait.
  const textW = landscape ? W - m * 2 - qrSize - 12 : W - m * 2;
  const cx = landscape ? m : W / 2;
  const center = !landscape;

  // Brand mark.
  hex(doc, 'text', pal.primary);
  let y = landscape ? 13 : 16;
  if (card.brand === 'WESTLA') {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    face.spaced(brandMark(card), cx, y, 1.6, { center });
  } else if (card.brand === 'WONDERWOOD') {
    face.setSerif(16);
    face.text(brandMark(card), cx, y, { center });
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    face.spaced(brandMark(card).toUpperCase(), cx, y, 1.4, { center });
  }
  y += landscape ? 4 : 5;
  hex(doc, 'draw', pal.gold);
  doc.setLineWidth(0.3);
  face.line(center ? cx - 7 : cx, y, center ? cx + 7 : cx + 14, y);

  // Model name in Cormorant, shrunk until two lines fit.
  hex(doc, 'text', pal.ink);
  let size = landscape ? 28 : 26;
  let lines: string[] = [];
  for (; size >= 15; size -= 1) {
    face.setSerif(size);
    lines = doc.splitTextToSize(card.name, textW) as string[];
    if (lines.length <= 2) break;
  }
  face.setSerif(size);
  y += size * PT * 0.95 + 2;
  for (const ln of lines.slice(0, 2)) {
    face.text(ln, cx, y, { center });
    y += size * PT * 1.0;
  }

  // Spec lines (helvetica): label in muted caps-free small text, value in ink.
  y += landscape ? 1 : 2;
  doc.setFontSize(8);
  for (const s of card.specLines.slice(0, 3)) {
    doc.setFont('helvetica', 'normal');
    hex(doc, 'text', pal.muted);
    const label = `${s.label}  `;
    const lw = doc.getTextWidth(label);
    const value = (doc.splitTextToSize(s.value, Math.max(20, textW - lw)) as string[])[0];
    const full = center ? lw + doc.getTextWidth(value) : 0;
    const sx = center ? cx - full / 2 : cx;
    face.text(label, sx, y);
    hex(doc, 'text', pal.ink);
    face.text(value, sx + lw, y);
    y += 4.6;
  }

  // Colour dots with their names.
  const dots = card.colours.slice(0, MAX_DOTS);
  if (dots.length) {
    y += landscape ? 2.5 : 3;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    const items = dots.map((c) => ({ c, w: 4.4 + doc.getTextWidth(c.name) + 3.2 }));
    const extra = card.colours.length - dots.length;
    const moreText = extra > 0 ? `+${extra} more` : '';
    const rowMax = textW;
    let rowItems: typeof items = [];
    let rowW = 0;
    const rows: (typeof items)[] = [];
    for (const it of items) {
      if (rowItems.length && rowW + it.w > rowMax) {
        rows.push(rowItems);
        rowItems = [];
        rowW = 0;
      }
      rowItems.push(it);
      rowW += it.w;
    }
    if (rowItems.length) rows.push(rowItems);
    rows.slice(0, 2).forEach((row, ri) => {
      const total = row.reduce((n, it) => n + it.w, 0);
      let dx = center ? cx - total / 2 : cx;
      for (const it of row) {
        hex(doc, 'fill', it.c.hex && /^#[0-9a-f]{6}$/i.test(it.c.hex) ? it.c.hex : '#E2DCD1');
        hex(doc, 'draw', pal.line);
        doc.setLineWidth(0.2);
        face.circle(dx + 1.4, y - 0.9, 1.4, 'FD');
        hex(doc, 'text', pal.ink);
        face.text(it.c.name, dx + 4.4, y);
        dx += it.w;
      }
      if (ri === 0 && moreText && rows.length === 1) {
        hex(doc, 'text', pal.muted);
        face.text(moreText, dx, y);
      }
      y += 4.4;
    });
  }

  // QR + caption + SKU.
  const qx = landscape ? W - m - qrSize : (W - qrSize) / 2;
  const qy = landscape ? (H - qrSize - 10) / 2 : H - m - qrSize - 14;
  face.image(qrUrl, qx, qy, qrSize);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  hex(doc, 'text', pal.primary);
  face.text(caption, qx + qrSize / 2, qy + qrSize + 4.2, { center: true });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6);
  hex(doc, 'text', pal.muted);
  face.text(card.sku, landscape ? qx + qrSize / 2 : W / 2, qy + qrSize + 8, { center: true });
}

/** Wording under the QR. */
export const TENT_CAPTION = { whatsapp: 'Scan to enquire on WhatsApp', staff: 'Staff: scan to open the product' } as const;

export async function buildTentCardsPdf(cards: TentCard[], format: TentFormat, target: keyof typeof TENT_CAPTION): Promise<Blob> {
  if (!cards.length) throw new Error('Select at least one product.');
  const [{ jsPDF }, QRCode] = await Promise.all([import('jspdf'), import('qrcode')]);
  const F = TENT_FORMATS[format];
  const doc = new jsPDF({ unit: 'mm', format: [F.w, F.h], orientation: F.w > F.h ? 'landscape' : 'portrait', compress: true });
  const serif = await loadSerif(doc);
  const caption = TENT_CAPTION[target];

  for (let i = 0; i < cards.length; i++) {
    if (i > 0) doc.addPage([F.w, F.h], F.w > F.h ? 'landscape' : 'portrait');
    const card = cards[i];
    const qr = await QRCode.toDataURL(card.qr, { errorCorrectionLevel: 'M', margin: 1, width: card.qr.length > 120 ? 640 : 480 });
    if (format === 'A6_FLAT') {
      drawFace(doc, new Face(doc, F.w, F.h, 0, false, serif), card, qr, caption, F.w, F.h);
    } else {
      const half = F.h / 2;
      const turned = await rotate180(qr);
      // Top half turned 180°, bottom half upright: both read upright when the card stands folded.
      drawFace(doc, new Face(doc, F.w, half, 0, true, serif), card, turned, caption, F.w, half);
      drawFace(doc, new Face(doc, F.w, half, half, false, serif), card, qr, caption, F.w, half);
      // Fold line: dashed hairline with a tiny label at the edge.
      doc.setLineWidth(0.15);
      doc.setDrawColor(190, 184, 172);
      doc.setLineDashPattern([1.6, 1.6], 0);
      doc.line(4, half, F.w - 4, half);
      doc.setLineDashPattern([], 0);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5);
      doc.setTextColor(150, 144, 132);
      doc.text('fold', F.w - 4, half - 0.8, { align: 'right' });
    }
  }
  return doc.output('blob');
}
