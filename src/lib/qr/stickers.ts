'use client';

import { barcodeDataUrl, staffQrDataUrl } from '@/lib/qr/id-card';
import type { CardQrStyle } from '@/lib/qr/card-qr';

/**
 * Print-ready sticker PDFs (client-side, jsPDF + qrcode).
 *   A4_24   3 × 8  labels, 70 × 37.1 mm  (full-bleed A4 sheet)
 *   A4_40   4 × 10 labels, 52.5 × 29.7 mm
 *   T50x25  thermal roll, one 50 × 25 mm label per page
 *   T50x50  thermal roll, one 50 × 50 mm label per page
 */
export const STICKER_LAYOUTS = {
  A4_24: { label: 'A4, 24 labels, 70 × 37 mm', kind: 'sheet', cols: 3, rows: 8, w: 70, h: 297 / 8 },
  A4_40: { label: 'A4, 40 labels, 52.5 × 30 mm', kind: 'sheet', cols: 4, rows: 10, w: 52.5, h: 29.7 },
  T50x25: { label: 'Label roll, 50 × 25 mm', kind: 'roll', cols: 1, rows: 1, w: 50, h: 25 },
  T50x50: { label: 'Label roll, 50 × 50 mm', kind: 'roll', cols: 1, rows: 1, w: 50, h: 50 },
} as const;
export type StickerLayout = keyof typeof STICKER_LAYOUTS;

export type Sticker = {
  qr: string; // encoded value (URL, employee code, or card text)
  /** 'barcode' draws `qr` as a Code 128 barcode instead of a QR (staff ID cards). */
  kind?: 'qr' | 'barcode';
  title: string; // bold first line (e.g. SKU)
  lines: string[]; // smaller lines (brand, name, colour, set label)
  /** A staff verification label only: draws the Staff ID QR style with this company's emblem (or clean plain V4-M). */
  staff?: { organisation: string; style?: CardQrStyle };
};

export async function buildStickerPdf(stickers: Sticker[], layout: StickerLayout): Promise<Blob> {
  const [{ jsPDF }, QRCode] = await Promise.all([import('jspdf'), import('qrcode')]);
  const L = STICKER_LAYOUTS[layout];
  const doc =
    L.kind === 'sheet'
      ? new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true })
      : new jsPDF({ unit: 'mm', format: [L.w, L.h], orientation: L.w > L.h ? 'landscape' : 'portrait', compress: true });

  const qrCache = new Map<string, string>();
  const qrFor = async (value: string, kind: 'qr' | 'barcode' = 'qr', staff?: Sticker['staff']) => {
    const style: CardQrStyle = staff?.style === 'plain' ? 'plain' : 'logo';
    const key = `${kind}:${staff?.organisation ?? ''}:${style}:${value}`;
    let url = qrCache.get(key);
    if (!url) {
      url = kind === 'barcode' ? await barcodeDataUrl(value) : staff ? await staffQrDataUrl(value, staff.organisation, 1024, { style }) : await QRCode.toDataURL(value, { errorCorrectionLevel: 'M', margin: 1, width: value.length > 120 ? 520 : 360 });
      qrCache.set(key, url);
    }
    return url;
  };

  const perPage = L.cols * L.rows;
  for (let i = 0; i < stickers.length; i++) {
    const slot = i % perPage;
    if (i > 0 && slot === 0) doc.addPage(L.kind === 'sheet' ? 'a4' : [L.w, L.h], L.w > L.h && L.kind === 'roll' ? 'landscape' : 'portrait');
    const x = (slot % L.cols) * L.w;
    const y = Math.floor(slot / L.cols) * L.h;
    if (stickers[i].kind === 'barcode') drawBarcodeSticker(doc, stickers[i], await qrFor(stickers[i].qr, 'barcode'), x, y, L.w, L.h);
    else drawSticker(doc, stickers[i], await qrFor(stickers[i].qr, 'qr', stickers[i].staff), x, y, L.w, L.h);
  }
  return doc.output('blob');
}

/** Wide barcode across the label, name and ID below it. */
function drawBarcodeSticker(doc: Doc, s: Sticker, barcodeUrl: string, x: number, y: number, w: number, h: number) {
  const pad = Math.min(w, h) * 0.07;
  const bw = w - pad * 2;
  const bh = Math.min(h * 0.5, bw * 0.28);
  doc.addImage(barcodeUrl, 'PNG', x + pad, y + pad * 0.8, bw, bh);
  writeText(doc, s, x + pad, y + pad * 0.8 + bh + pad * 0.3, bw, y + h - (y + pad * 0.8 + bh + pad * 0.3) - pad * 0.3, h, true);
}

type Doc = InstanceType<(typeof import('jspdf'))['jsPDF']>;

function drawSticker(doc: Doc, s: Sticker, qrDataUrl: string, x: number, y: number, w: number, h: number) {
  const pad = Math.min(w, h) * 0.07;
  const horizontal = w / h >= 1.4;

  if (horizontal) {
    const q = h - pad * 2;
    doc.addImage(qrDataUrl, 'PNG', x + pad, y + pad, q, q);
    const tx = x + pad * 1.6 + q;
    const tw = w - (tx - x) - pad;
    writeText(doc, s, tx, y + pad, tw, h - pad * 2, h);
  } else {
    const q = Math.min(w - pad * 2, h * 0.62);
    doc.addImage(qrDataUrl, 'PNG', x + (w - q) / 2, y + pad * 0.6, q, q);
    const ty = y + pad * 0.6 + q + pad * 0.4;
    writeText(doc, s, x + pad, ty, w - pad * 2, y + h - ty - pad * 0.4, h, true);
  }
}

function writeText(doc: Doc, s: Sticker, x: number, y: number, w: number, maxH: number, labelH: number, center = false) {
  const titlePt = Math.max(6.5, Math.min(11, labelH * 0.3));
  const bodyPt = Math.max(5.5, titlePt * 0.72);
  const ptToMm = 0.3528;
  let cy = y;
  const opts = center ? { align: 'center' as const } : undefined;
  const ax = center ? x + w / 2 : x;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(titlePt);
  cy += titlePt * ptToMm;
  doc.text(fit(doc, s.title, w), ax, cy, opts);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(bodyPt);
  const lineH = bodyPt * ptToMm * 1.25;
  for (const line of s.lines.filter(Boolean)) {
    const wrapped = doc.splitTextToSize(line, w) as string[];
    for (const part of wrapped.slice(0, 2)) {
      if (cy + lineH > y + maxH) return;
      cy += lineH;
      doc.text(part, ax, cy, opts);
    }
  }
}

function fit(doc: Doc, text: string, w: number) {
  if (doc.getTextWidth(text) <= w) return text;
  let t = text;
  while (t.length > 1 && doc.getTextWidth(t + '…') > w) t = t.slice(0, -1);
  return t + '…';
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
