import 'server-only';
import { jsPDF } from 'jspdf';
import { amountInWordsINR, formatRsPlain, orderTotals } from '@/lib/money';
import type { OrderLine, OrderView } from '@/lib/orders-shared';
import type { OrderSettings } from '@/lib/orders';

/*
 * Branded A4 PDFs, drawn directly with jsPDF (built-in Helvetica: the rupee sign is written "Rs.").
 *   Quotation: header, customer, items (thumbnail, SKU, product/colour, qty, rate, discount, net), GST summary, total + words, disclaimer.
 *   Locked PI: header with GSTIN, bill-to + ship-to, itemised GST table with thumbnails, totals + words, advance block, bank + UPI, terms, signatory.
 * The caller has already checked the role; this module only formats what loadOrder returned.
 */

const INK: [number, number, number] = [24, 24, 27];
const MUTED: [number, number, number] = [113, 113, 122];
const HAIR: [number, number, number] = [221, 218, 211];
const PAPER: [number, number, number] = [250, 249, 247];

const W = 210;
const H = 297;
const M = 14;
const RIGHT = W - M;
const THUMB = 11; // 11 mm crisp square thumbnail inside each item row

const dateIN = (iso: string) => new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(iso));

type Col = { key: string; label: string; w: number; align: 'left' | 'right' | 'center' };

/** Validate that a server-signed thumbnail URL belongs to our configured Supabase storage host before fetching. */
function isTrustedStorageUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const configured = process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL) : null;
    if (configured && u.origin !== configured.origin) return false;
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.pathname.includes('/storage/v1/');
  } catch {
    return false;
  }
}

/**
 * Fetch and convert signed product thumbnails (stored as WebP in Supabase) to small square JPEGs that jsPDF can embed
 * reliably. Never throws: missing, expired, slow, or malformed photos cleanly return null so PDF generation cannot fail.
 */
async function loadPdfThumbs(urls: (string | null | undefined)[]): Promise<Map<string, Uint8Array>> {
  const unique = [...new Set(urls.filter((u): u is string => Boolean(u) && isTrustedStorageUrl(u!)))];
  const out = new Map<string, Uint8Array>();
  if (unique.length === 0) return out;
  let sharpMod: (typeof import('sharp'))['default'] | null = null;
  try {
    sharpMod = (await import('sharp')).default;
  } catch {
    sharpMod = null;
  }

  await Promise.all(
    unique.map(async (url) => {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(4000), cache: 'no-store' });
        if (!res.ok) return;
        const arr = new Uint8Array(await res.arrayBuffer());
        if (arr.byteLength === 0 || arr.byteLength > 4 * 1024 * 1024) return;
        if (sharpMod) {
          const jpg = await sharpMod(Buffer.from(arr))
            .rotate()
            .resize(140, 140, { fit: 'cover', position: 'centre' })
            .flatten({ background: '#FAF9F7' })
            .jpeg({ quality: 84 })
            .toBuffer();
          out.set(url, new Uint8Array(jpg));
          return;
        }
        // Fallback without sharp: accept JPEG magic bytes directly (jsPDF reliably embeds baseline JPEG).
        if (arr[0] === 0xff && arr[1] === 0xd8) out.set(url, arr);
      } catch {
        /* fallback cleanly to no thumbnail */
      }
    }),
  );
  return out;
}

export async function buildOrderPdf(order: OrderView, settings: OrderSettings): Promise<{ bytes: Uint8Array; filename: string }> {
  const isPI = order.docType === 'PI';
  const lines = order.items.filter((l) => l.qty > 0);
  const thumbs = await loadPdfThumbs(lines.map((l) => l.imageUrl));

  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  doc.setProperties({ title: `${order.docNumber ?? 'Document'} · INDFURN`, creator: 'INDFURN Smart Catalogue' });
  let y = M;

  const text = (s: string, x: number, yy: number, o: { size?: number; bold?: boolean; color?: [number, number, number]; align?: 'left' | 'right' | 'center'; maxW?: number } = {}) => {
    doc.setFont('helvetica', o.bold ? 'bold' : 'normal');
    doc.setFontSize(o.size ?? 9);
    doc.setTextColor(...(o.color ?? INK));
    if (o.maxW) {
      const lines = doc.splitTextToSize(s, o.maxW) as string[];
      doc.text(lines, x, yy, { align: o.align ?? 'left' });
      return lines.length;
    }
    doc.text(s, x, yy, { align: o.align ?? 'left' });
    return 1;
  };
  const rule = (yy: number, color = HAIR) => {
    doc.setDrawColor(...color);
    doc.setLineWidth(0.2);
    doc.line(M, yy, RIGHT, yy);
  };

  /* ---- header ---- */
  text(settings.company.name || 'INDFURN', M, y + 6, { size: 20, bold: true });
  const addr = [settings.company.address, [settings.company.phone, settings.company.email].filter(Boolean).join('  ·  '), settings.company.gstin ? `GSTIN: ${settings.company.gstin}` : '']
    .filter(Boolean);
  let hy = y + 11;
  for (const a of addr) hy += text(a, M, hy, { size: 8, color: MUTED, maxW: 95 }) * 3.6;
  text(isPI ? 'PROFORMA INVOICE' : 'QUOTATION', RIGHT, y + 6, { size: 14, bold: true, align: 'right' });
  text(`No: ${order.docNumber ?? '-'}`, RIGHT, y + 12, { size: 9.5, bold: true, align: 'right' });
  text(`Date: ${dateIN(isPI ? (order.lockedAt ?? order.updatedAt) : order.updatedAt)}`, RIGHT, y + 17, { size: 9, color: MUTED, align: 'right' });
  if (isPI && order.revisionOfNumber) text(`Revision of ${order.revisionOfNumber}`, RIGHT, y + 22, { size: 8, color: MUTED, align: 'right' });
  y = Math.max(hy, y + 24) + 2;
  rule(y);
  y += 6;

  /* ---- parties ---- */
  const c = order.customer;
  const party = (title: string, x: number, lines: string[]) => {
    text(title, x, y, { size: 8, bold: true, color: MUTED });
    let py = y + 5;
    for (const l of lines.filter(Boolean)) py += text(l, x, py, { size: 9, maxW: 80 }) * 4;
    return py;
  };
  const billLines = [c.business ?? '', c.name, c.billing ?? '', c.gstin ? `GSTIN: ${c.gstin}` : '', `Mobile: ${c.mobile}`];
  const left = party(isPI ? 'BILL TO' : 'QUOTATION FOR', M, billLines);
  let right = y;
  if (isPI) right = party('SHIP TO', M + 95, [c.business ?? c.name, c.shipping ?? c.billing ?? '']);
  else right = party('PLACE OF SUPPLY', M + 95, [order.gstType === 'INTRA_STATE' ? `${settings.company.state} (intra-state)` : 'Other state (inter-state)']);
  y = Math.max(left, right) + 3;

  /* ---- items table ---- */
  const cols: Col[] = isPI
    ? [
        { key: 'n', label: '#', w: 8, align: 'left' },
        { key: 'item', label: 'Item', w: 62, align: 'left' },
        { key: 'qty', label: 'Qty', w: 10, align: 'right' },
        { key: 'rate', label: 'Rate', w: 22, align: 'right' },
        { key: 'disc', label: 'Discount', w: 20, align: 'right' },
        { key: 'taxable', label: 'Taxable', w: 24, align: 'right' },
        { key: 'gstp', label: 'GST %', w: 12, align: 'right' },
        { key: 'gst', label: 'GST', w: 24, align: 'right' },
      ]
    : [
        { key: 'n', label: '#', w: 8, align: 'left' },
        { key: 'item', label: 'Item', w: 84, align: 'left' },
        { key: 'qty', label: 'Qty', w: 12, align: 'right' },
        { key: 'rate', label: 'Rate', w: 24, align: 'right' },
        { key: 'disc', label: 'Discount', w: 26, align: 'right' },
        { key: 'net', label: 'Net amount', w: 28, align: 'right' },
      ];
  const xs: number[] = [];
  cols.reduce((x, col) => (xs.push(x), x + col.w), M);

  const drawHead = () => {
    doc.setFillColor(...PAPER);
    doc.rect(M, y, RIGHT - M, 7, 'F');
    cols.forEach((col, i) => {
      const x = col.align === 'right' ? xs[i] + col.w - 1.5 : xs[i] + 1.5;
      text(col.label, x, y + 4.7, { size: 8, bold: true, color: MUTED, align: col.align === 'right' ? 'right' : 'left' });
    });
    y += 7;
  };
  const ensure = (needed: number) => {
    if (y + needed > H - 28) {
      doc.addPage();
      y = M;
      drawHead();
    }
  };
  const discText = (l: OrderLine) =>
    l.discountValue > 0 ? (l.discountType === 'PERCENT' ? `${l.discountValue}%` : `${formatRsPlain(l.discountValue)} / unit`) : '-';

  drawHead();
  lines.forEach((l, idx) => {
    const thumbX = xs[1] + 1.5;
    const textX = thumbX + THUMB + 2.5;
    const textMaxW = Math.max(20, cols[1].w - (THUMB + 5.5));
    const itemLines = doc.splitTextToSize(`${l.name}${l.color ? ` (${l.color})` : ''}`, textMaxW) as string[];
    const rowH = Math.max(THUMB + 4, 4.2 * itemLines.length + 6.5);
    ensure(rowH + 1.5);
    const gst = orderTotals([{ base: l.base, qty: l.qty, netUnit: l.netUnit, gstRate: l.gstRate }], 'INTRA_STATE').gstAmount;
    const cells: Record<string, string> = {
      n: String(idx + 1),
      qty: String(l.qty),
      rate: formatRsPlain(l.base),
      disc: discText(l),
      net: formatRsPlain(l.lineTotal),
      taxable: formatRsPlain(l.lineTotal),
      gstp: `${l.gstRate}%`,
      gst: formatRsPlain(gst),
    };
    cols.forEach((col, i) => {
      if (col.key === 'item') return;
      const x = col.align === 'right' ? xs[i] + col.w - 1.5 : xs[i] + 1.5;
      text(cells[col.key], x, y + 5.5, { size: 8.5, align: col.align === 'right' ? 'right' : 'left' });
    });

    const thumbY = y + 2;
    doc.setFillColor(...PAPER);
    doc.rect(thumbX, thumbY, THUMB, THUMB, 'F');
    const imgBytes = l.imageUrl ? thumbs.get(l.imageUrl) : undefined;
    let drewThumb = false;
    if (imgBytes) {
      try {
        doc.addImage(imgBytes, 'JPEG', thumbX, thumbY, THUMB, THUMB);
        drewThumb = true;
      } catch {
        drewThumb = false;
      }
    }
    if (!drewThumb) {
      text('-', thumbX + THUMB / 2, thumbY + THUMB / 2 + 1, { size: 8, color: MUTED, align: 'center' });
    }
    doc.setDrawColor(...HAIR);
    doc.setLineWidth(0.2);
    doc.rect(thumbX, thumbY, THUMB, THUMB);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...INK);
    doc.text(itemLines, textX, y + 5.2);
    text(l.sku, textX, y + 5.2 + 4.2 * itemLines.length - 0.6, { size: 7, color: MUTED });
    y += rowH + 1.5;
    rule(y - 1);
  });

  /* ---- totals ---- */
  ensure(60);
  y += 3;
  const t = order.totals;
  const sumX = RIGHT - 78;
  const sumLine = (label: string, value: string, o: { bold?: boolean; big?: boolean; color?: [number, number, number] } = {}) => {
    text(label, sumX, y, { size: o.big ? 10 : 9, bold: o.bold, color: o.color ?? INK });
    text(value, RIGHT, y, { size: o.big ? 10.5 : 9, bold: o.bold, color: o.color ?? INK, align: 'right' });
    y += o.big ? 7 : 5.2;
  };
  sumLine('Subtotal (list value)', formatRsPlain(t.subtotal));
  if (t.itemDiscountTotal > 0) sumLine('Item discounts', `- ${formatRsPlain(t.itemDiscountTotal)}`);
  sumLine('Taxable value', formatRsPlain(t.taxable));
  if (order.gstType === 'INTRA_STATE') {
    const rates = t.byRate.length ? t.byRate : [{ rate: 18, taxable: 0, gst: 0 }];
    if (rates.length === 1) {
      sumLine(`CGST ${rates[0].rate / 2}%`, formatRsPlain(t.cgst));
      sumLine(`SGST ${rates[0].rate / 2}%`, formatRsPlain(t.sgst));
    } else {
      sumLine('CGST', formatRsPlain(t.cgst));
      sumLine('SGST', formatRsPlain(t.sgst));
    }
  } else {
    const rates = t.byRate;
    sumLine(rates.length === 1 ? `IGST ${rates[0].rate}%` : 'IGST', formatRsPlain(t.igst));
  }
  rule(y - 2.5, INK);
  y += 1.5;
  sumLine('Grand total', formatRsPlain(t.grandTotal), { bold: true, big: true });
  const wordsCount = text(`Amount in words: ${amountInWordsINR(t.grandTotal)}`, RIGHT, y - 1, { size: 8, color: MUTED, align: 'right', maxW: RIGHT - M });
  y += wordsCount * 3.8 + 1;

  if (isPI && order.advance.paid > 0) {
    y += 1;
    sumLine('Advance paid', formatRsPlain(order.advance.paid));
    sumLine(`Advance discount earned (${order.advance.rate}%)`, `- ${formatRsPlain(order.advance.discount)}`);
    sumLine('Balance payable', formatRsPlain(order.advance.balance), { bold: true });
  }

  /* ---- notes, disclaimer, terms, bank, signatory ---- */
  const block = (title: string, body: string) => {
    if (!body.trim()) return;
    const bodyLines = doc.splitTextToSize(body, RIGHT - M) as string[];
    ensure(8 + bodyLines.length * 3.8);
    y += 3;
    text(title, M, y, { size: 8, bold: true, color: MUTED });
    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...INK);
    doc.text(bodyLines, M, y);
    y += bodyLines.length * 3.8;
  };

  if (order.notes) block('NOTES', order.notes);
  if (!isPI) {
    block('DISCLAIMER', settings.disclaimer);
  } else {
    const b = settings.bank;
    const bank = [
      b.accountName && `Account name: ${b.accountName}`,
      b.bankName && `Bank: ${b.bankName}${b.branch ? `, ${b.branch}` : ''}`,
      b.accountNumber && `Account number: ${b.accountNumber}`,
      b.ifsc && `IFSC: ${b.ifsc}`,
      b.upiId && `UPI ID: ${b.upiId}`,
    ].filter(Boolean) as string[];
    block('BANK DETAILS', bank.length ? bank.join('\n') : 'Bank details will be shared by your INDFURN sales contact.');
    block('TERMS', settings.piTerms);
  }

  // Signatory sits at the end of the content, or on the bottom of the last page when there is room.
  ensure(26);
  const sy = Math.max(y + 12, H - 38);
  text(`For ${settings.company.name || 'INDFURN'}`, RIGHT, sy, { size: 9, bold: true, align: 'right' });
  doc.setDrawColor(...INK);
  doc.line(RIGHT - 52, sy + 14, RIGHT, sy + 14);
  text('Authorised signatory', RIGHT, sy + 18, { size: 8, color: MUTED, align: 'right' });

  /* ---- page footer ---- */
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    text(`${order.docNumber ?? ''}  ·  Page ${p} of ${pages}`, W / 2, H - 8, { size: 7.5, color: MUTED, align: 'center' });
  }

  const bytes = new Uint8Array(doc.output('arraybuffer'));
  return { bytes, filename: `${order.docNumber ?? 'document'}.pdf` };
}
