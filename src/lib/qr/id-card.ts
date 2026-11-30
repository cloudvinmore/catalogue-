'use client';

import { buildStaffCardText, type StaffCard } from '@/lib/auth/employee';

/** Code 128 barcode of the Staff ID only (no name, no phone): what the card's 1D barcode holds. */
export async function barcodeDataUrl(code: string, opts: { height?: number; width?: number } = {}): Promise<string> {
  const { default: JsBarcode } = await import('jsbarcode');
  const canvas = document.createElement('canvas');
  JsBarcode(canvas, code, { format: 'CODE128', displayValue: false, margin: 8, height: opts.height ?? 90, width: opts.width ?? 3, background: '#ffffff', lineColor: '#000000' });
  return canvas.toDataURL('image/png');
}

/** QR with the full company card text (multi-line). */
export async function cardQrDataUrl(card: StaffCard, width = 480): Promise<string> {
  const QRCode = await import('qrcode');
  return QRCode.toDataURL(buildStaffCardText(card), { errorCorrectionLevel: 'M', margin: 1, width });
}

const CARD_W = 85.6; // CR80 landscape, mm
const CARD_H = 54;

/**
 * One CR80 page per employee: details on the left, the full-details QR on the right, the Staff ID barcode along the bottom.
 * Role and password are never printed or encoded.
 */
export async function buildIdCardPdf(cards: StaffCard[]): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: [CARD_W, CARD_H], orientation: 'landscape', compress: true });
  for (let i = 0; i < cards.length; i++) {
    if (i > 0) doc.addPage([CARD_W, CARD_H], 'landscape');
    const c = cards[i];
    const [qr, bar] = await Promise.all([cardQrDataUrl(c, 520), barcodeDataUrl(c.employee_code, { height: 80, width: 3 })]);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text((c.organisation || 'Indfurn').toUpperCase(), 5, 7);

    doc.setFontSize(11);
    const name = doc.splitTextToSize(c.full_name, 46) as string[];
    doc.text(name.slice(0, 2), 5, 14);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    let y = 14 + Math.min(name.length, 2) * 4.2 + 1;
    for (const line of [c.designation, c.department, c.employee_code && `ID  ${c.employee_code}`, c.doj && `DOJ  ${c.doj.split('-').reverse().join('-')}`, c.blood_group && `Blood  ${c.blood_group}`, c.emergency_phone && `Emergency  ${c.emergency_phone}`]) {
      if (!line || y > 36) continue;
      for (const part of (doc.splitTextToSize(String(line), 48) as string[]).slice(0, 2)) {
        doc.text(part, 5, y);
        y += 3.4;
      }
    }

    doc.addImage(qr, 'PNG', 53, 4, 28, 28);
    doc.addImage(bar, 'PNG', 5, 38, 76, 12);
    doc.setFontSize(6);
    doc.text(c.employee_code, CARD_W / 2, 52.4, { align: 'center' });
  }
  return doc.output('blob');
}
