import 'server-only';
import { jsPDF } from 'jspdf';
import { CHARGE_MODE_LABEL, DECISION_LABEL, ticketLabel, type ChargeMode, type ComplaintDecision } from '@/lib/complaints/shared';
import { assertPriceFree } from '@/lib/price-guard';

/*
 * The handover voucher (047): one sheet that travels with the goods and comes back signed and sealed by the dealer. It is
 * price-free: the data comes from get_complaint_voucher_data, passes assertPriceFree, and every free-text value (a dealer
 * may have typed a figure into the product name) is scrubbed of amounts before it is drawn. "Paid" and "FOC" are words only.
 */
export type VoucherData = {
  token_no: string;
  firm: string;
  dealer_code: string | null;
  city: string | null;
  item: string | null;
  sku: string | null;
  qty: number;
  decision: ComplaintDecision;
  charge: ChargeMode | null;
  driver_name: string | null;
  vehicle_no: string | null;
};

export type VoucherSize = 'a5' | 'a4';

const INK: [number, number, number] = [24, 24, 27];
const MUTED: [number, number, number] = [113, 113, 122];
const HAIR: [number, number, number] = [200, 196, 188];

const AMOUNT_PATTERNS = [
  /@\s*[\d][\d,.]*\s*(?:\/-)?/g,
  /[₹]\s*[\d][\d,.]*\s*(?:\/-)?/g,
  /[₹]/g,
  /\b(?:rs\.?|inr|rupees?)\s*[\d][\d,.]*\s*(?:\/-)?/gi,
  /[\d][\d,.]*\s*(?:\/-|rs\b\.?|inr\b|rupees?\b)/gi,
  /\b(?:mrp|dp|price|cost)\b\s*(?:is\b)?\s*[:=-]?\s*[\d][\d,.]*/gi,
];

/** Free text as it may be printed: amounts removed, one line. */
export function scrubAmounts(value: string | null | undefined): string {
  let out = value ?? '';
  for (const re of AMOUNT_PATTERNS) out = out.replace(re, ' ');
  return out.replace(/\(\s*\)/g, ' ').replace(/\s+/g, ' ').trim();
}

const dateIN = (d: Date) => new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(d);

export function buildVoucherPdf(data: VoucherData, opts: { qty?: number; size?: VoucherSize; date?: Date } = {}): { bytes: Uint8Array; filename: string } {
  assertPriceFree(data, 'handover voucher');
  const size = opts.size ?? 'a5';
  // Drawn on an A5 grid (148 x 210 mm). A4 has the same proportions, so it is the same drawing scaled up.
  const k = size === 'a4' ? 210 / 148 : 1;
  const W = 148;
  const M = 11;
  const RIGHT = W - M;

  const doc = new jsPDF({ unit: 'mm', format: size, compress: true });
  doc.setProperties({ title: `Handover voucher, ${ticketLabel(data.token_no)}`, creator: 'INDFURN Smart Catalogue' });

  const text = (s: string, x: number, y: number, o: { size?: number; bold?: boolean; color?: [number, number, number]; align?: 'left' | 'right'; maxW?: number; maxLines?: number } = {}) => {
    doc.setFont('helvetica', o.bold ? 'bold' : 'normal');
    doc.setFontSize((o.size ?? 9) * k);
    doc.setTextColor(...(o.color ?? INK));
    let lines = o.maxW ? (doc.splitTextToSize(s, o.maxW * k) as string[]) : [s];
    if (o.maxLines && lines.length > o.maxLines) lines = [...lines.slice(0, o.maxLines - 1), `${lines[o.maxLines - 1].replace(/.{3}$/, '')}...`];
    doc.text(lines, x * k, y * k, { align: o.align ?? 'left' });
    return lines.length;
  };
  const line = (x1: number, y1: number, x2: number, color = HAIR) => {
    doc.setDrawColor(...color);
    doc.setLineWidth(0.2 * k);
    doc.line(x1 * k, y1 * k, x2 * k, y1 * k);
  };
  const box = (x: number, y: number, w: number, h: number) => {
    doc.setDrawColor(...INK);
    doc.setLineWidth(0.3 * k);
    doc.roundedRect(x * k, y * k, w * k, h * k, 2 * k, 2 * k, 'S');
  };

  let y = M;
  text('INDFURN', M, y + 6, { size: 20, bold: true });
  text('Handover voucher', RIGHT, y + 3, { size: 12, bold: true, align: 'right' });
  text(ticketLabel(data.token_no), RIGHT, y + 9, { size: 9.5, bold: true, align: 'right' });
  text(`Date ${dateIN(opts.date ?? new Date())}`, RIGHT, y + 14, { size: 8.5, color: MUTED, align: 'right' });
  y += 19;
  line(M, y, RIGHT, INK);
  y += 7;

  const VALUE_X = M + 34;
  /** One labelled row. An empty value prints as a line to write on. */
  const row = (label: string, value: string) => {
    text(label, M, y, { size: 8.5, color: MUTED });
    let used = 1;
    if (value) used = text(value, VALUE_X, y, { size: 10, bold: true, maxW: RIGHT - VALUE_X, maxLines: 3 });
    else line(VALUE_X, y + 0.8, RIGHT);
    y += 4.4 * used + 3.6;
  };

  row('Dealer', scrubAmounts(data.firm));
  const where = [data.dealer_code, scrubAmounts(data.city)].filter(Boolean).join(', ');
  if (where) row('Partner ID', where);
  row('Product or item', scrubAmounts(data.item));
  row('Code', scrubAmounts(data.sku));
  row('Quantity', String(opts.qty ?? data.qty));
  row('Decision', DECISION_LABEL[data.decision]);
  if (data.charge) row('Charge', CHARGE_MODE_LABEL[data.charge]);
  row('Driver', scrubAmounts(data.driver_name));
  row('Vehicle no.', scrubAmounts(data.vehicle_no));

  // The signing block sits at a fixed height, so it is in the same place on every voucher.
  y = 142;
  text('Received the above in good order.', M, y, { size: 9 });
  y += 9;
  text('Name of receiver', M, y, { size: 8.5, color: MUTED });
  line(VALUE_X, y + 0.8, RIGHT);
  y += 6;
  const gap = 6;
  const boxW = (RIGHT - M - gap) / 2;
  box(M, y, boxW, 33);
  box(M + boxW + gap, y, boxW, 33);
  text('Dealer signature', M + 3, y + 29.5, { size: 8, color: MUTED });
  text('Shop seal', M + boxW + gap + 3, y + 29.5, { size: 8, color: MUTED });

  text(`${ticketLabel(data.token_no)}. Return this copy to INDFURN, signed and sealed.`, M, 201, { size: 7.5, color: MUTED });

  const safe = data.token_no.replace(/[^A-Za-z0-9-]/g, '');
  return { bytes: new Uint8Array(doc.output('arraybuffer')), filename: `Handover-${safe}.pdf` };
}
