'use client';

import { DESPATCH_STATUS_LABEL, formatGatePassQr, type DespatchPass } from '@/lib/despatch-shared';

const fmtIst = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Kolkata',
      }).format(new Date(iso))
    : 'Not yet';

/**
 * Generates a strictly price-free A4 Gate Pass & Loading Slip PDF (jsPDF + QRCode).
 * Never accepts or renders any currency, rate, discount, tax, customer mobile, or GSTIN.
 */
export async function buildGatePassPdf(pass: DespatchPass): Promise<Blob> {
  const [{ jsPDF }, QRCode] = await Promise.all([import('jspdf'), import('qrcode')]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  const W = 210;
  const margin = 14;
  const contentW = W - margin * 2;
  const qrDataUrl = await QRCode.toDataURL(formatGatePassQr(pass.gateToken), { errorCorrectionLevel: 'M', margin: 1, width: 320 });

  let y = 16;

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.setTextColor(22, 20, 18);
  doc.text('INDFURN', margin, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 95, 90);
  doc.text('PRICE-FREE WAREHOUSE DESPATCH & SECURITY GATE PASS', margin, y + 5.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(22, 20, 18);
  doc.text(pass.passNumber, W - margin, y, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Ref: ${pass.docNumber} · ${DESPATCH_STATUS_LABEL[pass.status]}`, W - margin, y + 5.5, { align: 'right' });

  y += 11;
  doc.setDrawColor(215, 210, 204);
  doc.line(margin, y, W - margin, y);
  y += 7;

  // Party & Transport block alongside scannable Gate QR
  const qrSize = 36;
  doc.addImage(qrDataUrl, 'PNG', W - margin - qrSize, y, qrSize, qrSize);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 95, 90);
  doc.text('SCAN AT SECURITY GATE', W - margin - qrSize / 2, y + qrSize + 4, { align: 'center' });

  const infoW = contentW - qrSize - 8;
  const details: [string, string][] = [
    ['Party / Destination', pass.customerLabel],
    ['PI Reference', pass.docNumber],
    ['Vehicle No.', pass.vehicleNumber || 'To be assigned'],
    ['Driver', [pass.driverName, pass.driverPhone].filter(Boolean).join(' · ') || 'Not specified'],
    ['Gate Pass Issued', fmtIst(pass.issuedAt)],
    ['Exited Gate', fmtIst(pass.exitedAt)],
  ];

  let iy = y + 3;
  for (const [label, val] of details) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 95, 90);
    doc.text(`${label}:`, margin, iy);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(22, 20, 18);
    const wrapped = doc.splitTextToSize(val, infoW - 36) as string[];
    doc.text(wrapped[0] ?? '', margin + 35, iy);
    iy += 6.2;
  }

  y = Math.max(iy + 4, y + qrSize + 10);

  if (pass.warehouseNote) {
    doc.setFillColor(246, 243, 239);
    doc.rect(margin, y, contentW, 10, 'F');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(60, 56, 52);
    doc.text(`Warehouse note: ${pass.warehouseNote.slice(0, 110)}`, margin + 3, y + 6.2);
    y += 14;
  }

  // Loading sheet table header (NO prices!)
  const drawTableHeader = () => {
    doc.setFillColor(34, 31, 28);
    doc.rect(margin, y, contentW, 8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(255, 255, 255);
    doc.text('#', margin + 3, y + 5.5);
    doc.text('ITEM & COLOUR', margin + 12, y + 5.5);
    doc.text('SKU', margin + 126, y + 5.5);
    doc.text('QTY', margin + 158, y + 5.5, { align: 'right' });
    doc.text('PACKED', W - margin - 3, y + 5.5, { align: 'right' });
    y += 10;
  };

  drawTableHeader();

  pass.items.forEach((item, idx) => {
    if (y > 266) {
      doc.addPage('a4', 'portrait');
      y = 18;
      drawTableHeader();
    }
    const packed = pass.packedItems[item.itemId] === true;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(22, 20, 18);
    doc.text(String(idx + 1), margin + 3, y + 4);

    const title = item.colorName ? `${item.productName} (${item.colorName})` : item.productName;
    const lines = (doc.splitTextToSize(title, 108) as string[]).slice(0, 2);
    doc.text(lines, margin + 12, y + 4);
    doc.text(item.sku, margin + 126, y + 4);
    doc.setFont('helvetica', 'bold');
    doc.text(String(item.qty), margin + 158, y + 4, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.text(packed ? '[ YES ]' : '[   ]', W - margin - 3, y + 4, { align: 'right' });

    const rowH = Math.max(8, lines.length * 4.5 + 3.5);
    doc.setDrawColor(232, 228, 222);
    doc.line(margin, y + rowH, W - margin, y + rowH);
    y += rowH + 1.5;
  });

  // Signatures
  const totalQty = pass.items.reduce((sum, it) => sum + it.qty, 0);
  if (y > 252) {
    doc.addPage('a4', 'portrait');
    y = 20;
  }
  y += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(22, 20, 18);
  doc.text(`Total Units: ${totalQty} (${pass.items.length} line items)`, margin, y);

  y += 18;
  doc.setDrawColor(160, 155, 148);
  doc.line(margin, y, margin + 52, y);
  doc.line(margin + 65, y, margin + 117, y);
  doc.line(W - margin - 52, y, W - margin, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 95, 90);
  doc.text('Warehouse Loader / Manager', margin, y + 4.5);
  doc.text('Driver Signature', margin + 65, y + 4.5);
  doc.text('Security Gate Stamp & Time', W - margin - 52, y + 4.5);

  return doc.output('blob');
}
