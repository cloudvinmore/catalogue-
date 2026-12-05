'use client';

import type { StaffCard } from '@/lib/auth/employee';
import { getQrBaseUrl } from '@/lib/qr/base-url';
import { monogram } from '@/lib/qr/monogram';

/** Code 128 barcode of the Staff ID only (no name, no phone): what the card's 1D barcode holds. */
export async function barcodeDataUrl(code: string, opts: { height?: number; width?: number } = {}): Promise<string> {
  const { default: JsBarcode } = await import('jsbarcode');
  const canvas = document.createElement('canvas');
  JsBarcode(canvas, code, { format: 'CODE128', displayValue: false, margin: 8, height: opts.height ?? 90, width: opts.width ?? 3, background: '#ffffff', lineColor: '#000000' });
  return canvas.toDataURL('image/png');
}

/** The public verification link a card's QR holds. */
export function cardLink(token: string): string {
  return `${getQrBaseUrl()}/id/${token}`;
}

/** QR a phone camera opens as the public ID card. Without a token (never for a stored person) it holds the Staff ID. */
export async function cardQrDataUrl(card: StaffCard, width = 480): Promise<string> {
  const QRCode = await import('qrcode');
  return QRCode.toDataURL(card.card_token ? cardLink(card.card_token) : card.employee_code, { errorCorrectionLevel: 'M', margin: 1, width });
}

/** The portrait cropped to 4:5 as JPEG (jsPDF cannot embed WebP everywhere). Null when it cannot be loaded. */
async function portraitDataUrl(url: string): Promise<string | null> {
  try {
    const bitmap = await createImageBitmap(await (await fetch(url)).blob());
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 400;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const scale = Math.max(canvas.width / bitmap.width, canvas.height / bitmap.height);
    const w = bitmap.width * scale;
    const h = bitmap.height * scale;
    ctx.drawImage(bitmap, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    bitmap.close();
    return canvas.toDataURL('image/jpeg', 0.9);
  } catch {
    return null;
  }
}

const CARD_W = 85.6; // CR80 landscape, mm
const CARD_H = 54;
const MASTHEAD_MM = (9 * 25.4) / 72; // the card's 9 pt masthead

/**
 * The INDFURN wordmark in its own face (`--font-wordmark`, the file the screen uses), drawn to a picture because jsPDF only
 * carries built-in fonts. Same spacing as `.font-wordmark`. Null when the face cannot be loaded: the card prints Helvetica.
 */
async function wordmarkPicture(): Promise<{ data: string; width: number; height: number; baseline: number } | null> {
  try {
    const family = getComputedStyle(document.documentElement).getPropertyValue('--font-wordmark').trim();
    if (!family) return null;
    const size = 160;
    const font = `600 ${size}px ${family}`;
    if (!(await document.fonts.load(font, 'INDFURN')).length) return null;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const letters = [...'INDFURN'];
    const gap = size * 0.2;
    ctx.font = font;
    const widths = letters.map((letter) => ctx.measureText(letter).width);
    canvas.width = Math.ceil(widths.reduce((sum, w) => sum + w, 0) + gap * (letters.length - 1));
    canvas.height = size;
    ctx.font = font; // resizing a canvas resets its state
    ctx.fillStyle = '#000000';
    const baseline = size * 0.8;
    let x = 0;
    letters.forEach((letter, i) => {
      ctx.fillText(letter, x, baseline);
      x += widths[i] + gap;
    });
    const mm = MASTHEAD_MM / size;
    return { data: canvas.toDataURL('image/png'), width: canvas.width * mm, height: size * mm, baseline: baseline * mm };
  } catch {
    return null;
  }
}

/**
 * One CR80 page per employee: portrait and details on the left, the verification QR on the right, the Staff ID barcode along the bottom.
 * Role and password are never printed or encoded.
 */
export async function buildIdCardPdf(cards: StaffCard[]): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: [CARD_W, CARD_H], orientation: 'landscape', compress: true });
  const mark = await wordmarkPicture();
  for (let i = 0; i < cards.length; i++) {
    if (i > 0) doc.addPage([CARD_W, CARD_H], 'landscape');
    const c = cards[i];
    const [qr, bar, photo] = await Promise.all([
      cardQrDataUrl(c, 520),
      barcodeDataUrl(c.employee_code, { height: 80, width: 3 }),
      c.photo_url ? portraitDataUrl(c.photo_url) : Promise.resolve(null),
    ]);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    // The brand masthead is the wordmark; another organisation (Vinmore) is plain text.
    const organisation = (c.organisation || 'Indfurn').toUpperCase();
    if (organisation === 'INDFURN' && mark) doc.addImage(mark.data, 'PNG', 5, 7 - mark.baseline, mark.width, mark.height, 'indfurn-wordmark');
    else doc.text(organisation, 5, 7);

    if (photo) doc.addImage(photo, 'JPEG', 5, 10, 17, 21.25);
    else {
      doc.setDrawColor(180);
      doc.rect(5, 10, 17, 21.25);
      doc.setFontSize(16);
      doc.text(monogram(c.full_name), 13.5, 22.5, { align: 'center' });
    }

    doc.setFontSize(10);
    const name = doc.splitTextToSize(c.full_name, 27) as string[];
    doc.text(name.slice(0, 2), 24, 14);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    let y = 14 + Math.min(name.length, 2) * 4.2 + 1;
    for (const line of [c.designation, c.department, c.employee_code && `ID  ${c.employee_code}`, c.doj && `DOJ  ${c.doj.split('-').reverse().join('-')}`, c.blood_group && `Blood  ${c.blood_group}`, c.emergency_phone && `Emergency  ${c.emergency_phone}`]) {
      if (!line || y > 36) continue;
      for (const part of (doc.splitTextToSize(String(line), 28) as string[]).slice(0, 2)) {
        if (y > 36) break;
        doc.text(part, 24, y);
        y += 3.2;
      }
    }

    doc.addImage(qr, 'PNG', 53, 4, 28, 28);
    doc.addImage(bar, 'PNG', 5, 38, 76, 12);
    doc.setFontSize(6);
    doc.text(c.employee_code, CARD_W / 2, 52.4, { align: 'center' });
  }
  return doc.output('blob');
}
