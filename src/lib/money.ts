import { cartonSplit } from '@/lib/carton';

/** Round half away from zero to 2 decimals (paise). Single source of truth for money rounding. */
export function round2(value: number): number {
  return Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * 100) / 100;
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const inrWhole = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

export function formatINR(value: number | string | null | undefined, opts?: { whole?: boolean }): string {
  const n = typeof value === 'string' ? Number(value) : value ?? 0;
  if (!Number.isFinite(n)) return '—';
  return (opts?.whole ? inrWhole : inr).format(n);
}

/** Whole rupees when there are no paise, otherwise 2 decimals. */
export const formatRupees = (n: number) => formatINR(n, { whole: Number.isInteger(n) });

/**
 * DP + GST above MRP: the dealer price, tax added, is higher than the shelf price. Shown as "Check margin" on approvals and the
 * bulk sheet; a flag, never a block (a clearance line may be sold on purpose).
 */
export const marginIsNegative = (dp: number, mrp: number, gst: number) => dp * (1 + gst / 100) > mrp + 0.005;

/** Plain-text amount for PDFs (the built-in PDF fonts have no rupee glyph): "Rs. 1,23,456.00". */
export function formatRsPlain(value: number): string {
  return `Rs. ${new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}`;
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function wordsBelowThousand(n: number): string {
  const parts: string[] = [];
  if (n >= 100) {
    parts.push(`${ONES[Math.floor(n / 100)]} Hundred`);
    n %= 100;
  }
  if (n >= 20) {
    parts.push(TENS[Math.floor(n / 10)]);
    if (n % 10 > 0) parts.push(ONES[n % 10]);
  } else if (n > 0) {
    parts.push(ONES[n]);
  }
  return parts.join(' ');
}

function integerToIndianWords(n: number): string {
  if (n === 0) return 'Zero';
  const scales: [number, string][] = [
    [10_000_000, 'Crore'],
    [100_000, 'Lakh'],
    [1_000, 'Thousand'],
  ];
  const parts: string[] = [];
  let rem = n;
  for (const [unit, label] of scales) {
    if (rem >= unit) {
      const q = Math.floor(rem / unit);
      rem %= unit;
      parts.push(`${integerToIndianWords(q)} ${label}`);
    }
  }
  if (rem > 0) parts.push(wordsBelowThousand(rem));
  return parts.join(' ');
}

/** Convert an INR amount into Indian numbering words for Quotation & PI PDFs (e.g. "INR One Lakh Two Thousand Only"). */
export function amountInWordsINR(value: number): string {
  if (!Number.isFinite(value) || value < 0) return 'INR Zero Only';
  const totalPaise = Math.round(value * 100);
  const wholeRupees = Math.floor(totalPaise / 100);
  const remPaise = totalPaise % 100;
  const base = `INR ${integerToIndianWords(wholeRupees)}`;
  return remPaise > 0 ? `${base} and ${wordsBelowThousand(remPaise)} Paise Only` : `${base} Only`;
}

/* ------------------------------------------------------------------------------------------------
 * Orders. The GST basis follows the price tier (see `isGstInclusiveTier`):
 *   MRP lines INCLUDE GST      gross = net unit * qty; taxable = round2(gross / (1 + r)); GST = gross - taxable
 *   Dealer price lines are + GST   taxable = net unit * qty; GST = round2(taxable * r)
 * and in both cases:
 *   net unit    = base minus the manual discount (PERCENT of base, or FIXED rupees off EACH unit)
 *   line total  = the taxable value (what order_items.line_total stores)
 *   subtotal    = sum(base * qty)                     (list value before discounts)
 *   discounts   = subtotal - sum(net unit * qty)
 *   grand total = sum(line totals) + GST
 * Documents already sent are never recomputed on a new basis: their basis is read back from the stored lines.
 * Everything is computed in integer paise so the browser preview and the server always agree to the paisa.
 * The server recomputes every figure from the database; nothing a client sends is trusted.
 * ---------------------------------------------------------------------------------------------- */

export type DiscountType = 'PERCENT' | 'FIXED';
export type GstType = 'INTRA_STATE' | 'INTER_STATE';

const paise = (rupees: number) => Math.round(rupees * 100);
const rupees = (p: number) => p / 100;
/** Integer division rounding half up (all values here are non-negative). */
const divRound = (num: number, den: number) => Math.floor((num * 2 + den) / (den * 2));

/** The discount rules: percent 0-100, flat rupees 0 up to the base price (per unit). Returns an error message or null. */
export function discountError(base: number, type: DiscountType | null, value: number): string | null {
  if (!Number.isFinite(value) || value < 0) return 'Discount cannot be negative.';
  if (value === 0) return null;
  if (!type) return 'Choose percent or rupees for the discount.';
  if (type === 'PERCENT' && value > 100) return 'A percentage discount can be at most 100%. Enter a smaller number.';
  if (type === 'FIXED' && paise(value) > paise(base)) return `Discount cannot exceed the item price (${formatRupees(base)}). Enter a smaller amount.`;
  return null;
}

/** A line's discount as a percentage of its rate (a rupee amount converted), for the approval limits. */
export function effectiveDiscountPct(base: number, type: DiscountType | null, value: number): number {
  if (!type || !(value > 0) || !(base > 0)) return 0;
  return Math.min(100, round2(type === 'PERCENT' ? value : (value * 100) / base));
}

export function netUnitPrice(base: number, type: DiscountType | null, value: number): number {
  const b = paise(base);
  if (!type || !(value > 0)) return rupees(b);
  if (type === 'PERCENT') return rupees(divRound(b * (10000 - Math.min(10000, paise(value))), 10000));
  return rupees(Math.max(0, b - paise(value)));
}

/** MRP is quoted with GST inside it; dealer price has GST added on top. */
export const isGstInclusiveTier = (tier: 'DP' | 'MRP') => tier === 'MRP';

/** The price label that goes with the basis: "GST included" or "+ GST 18%". */
export const gstBasisLabel = (inclusive: boolean, gstRate: number) => (inclusive ? 'GST included' : `+ GST ${gstRate}%`);

/** Taxable value and GST (in paise) of one line's net amount, on either basis. */
function splitGst(netP: number, gstRate: number, inclusive: boolean): { taxableP: number; gstP: number } {
  if (!inclusive) return { taxableP: netP, gstP: divRound(netP * paise(gstRate), 10000) };
  const taxableP = divRound(netP * 10000, 10000 + paise(gstRate));
  return { taxableP, gstP: netP - taxableP };
}

export type LineInput = { base: number; qty: number; discountType: DiscountType | null; discountValue: number; gstRate: number; gstInclusive?: boolean };
export type LineFigures = {
  netUnit: number;
  /** Discount per unit in rupees. */
  discountPerUnit: number;
  /** Taxable value (excludes GST on both bases). */
  lineTotal: number;
  /** What the line is priced at: net unit * qty (with GST inside for MRP, without it for dealer price). */
  netTotal: number;
  /** base * qty before the discount. */
  listTotal: number;
  gst: number;
  /** lineTotal + gst: what the customer pays for the line. */
  withGst: number;
};

export function lineFigures(l: LineInput): LineFigures {
  const qty = Math.max(0, Math.floor(l.qty));
  const netUnit = netUnitPrice(l.base, l.discountType, l.discountValue);
  const netP = paise(netUnit) * qty;
  const { taxableP, gstP } = splitGst(netP, l.gstRate, Boolean(l.gstInclusive));
  return {
    netUnit,
    discountPerUnit: rupees(paise(l.base) - paise(netUnit)),
    lineTotal: rupees(taxableP),
    netTotal: rupees(netP),
    listTotal: rupees(paise(l.base) * qty),
    gst: rupees(gstP),
    withGst: rupees(taxableP + gstP),
  };
}

/* ------------------------------------------------------------------------------------------------
 * Loose-piece charge (058): on dealer-price drafts, pieces outside a full carton carry a percentage of the LIST dealer
 * price. Mirrors app.loose_piece_charge; Postgres writes the stored figure, this previews it.
 * ---------------------------------------------------------------------------------------------- */

export const DEFAULT_LOOSE_PCT = 5;
export const MAX_LOOSE_PCT = 50;

/** The percentage from app_settings.loose_piece_rule, clamped the way the database clamps it. */
export function parseLoosePct(value: unknown): number {
  const pct = (value as { pct?: unknown } | null | undefined)?.pct;
  return typeof pct === 'number' && Number.isFinite(pct) ? round2(Math.min(MAX_LOOSE_PCT, Math.max(0, pct))) : DEFAULT_LOOSE_PCT;
}

export type LoosePiece = { looseQty: number; loosePct: number; looseSurcharge: number };

/** `packQty` null (no carton size, or an MRP line) charges nothing. A discount never changes this. */
export function loosePiece(l: { base: number; qty: number; packQty: number | null; pct: number }): LoosePiece {
  const loose = cartonSplit(Math.floor(l.qty), l.packQty)?.loose ?? 0;
  if (!loose) return { looseQty: 0, loosePct: 0, looseSurcharge: 0 };
  const perPieceP = divRound(paise(l.base) * paise(l.pct), 10000);
  return { looseQty: loose, loosePct: l.pct, looseSurcharge: rupees(perPieceP * loose) };
}

export type OrderTotals = {
  subtotal: number;
  itemDiscountTotal: number;
  /** MRP documents: the rates already contain the GST. */
  gstInclusive: boolean;
  /** Loose-piece charges, already inside `taxable`. */
  looseTotal: number;
  /** Line totals plus loose-piece charges. */
  taxable: number;
  gstAmount: number;
  cgst: number;
  sgst: number;
  igst: number;
  grandTotal: number;
  /** GST grouped by rate, for the PDF and the summary. */
  byRate: { rate: number; taxable: number; gst: number }[];
};

export function orderTotals(
  lines: { base: number; qty: number; netUnit: number; gstRate: number; looseSurcharge?: number }[],
  gstType: GstType,
  gstInclusive = false,
): OrderTotals {
  let subtotalP = 0;
  let netTotalP = 0;
  let looseTotalP = 0;
  let taxableP = 0;
  let gstP = 0;
  const groups = new Map<number, { taxable: number; gst: number }>();
  for (const l of lines) {
    const qty = Math.max(0, Math.floor(l.qty));
    const netP = paise(l.netUnit) * qty;
    const looseP = paise(l.looseSurcharge ?? 0);
    const { taxableP: lineP, gstP: lineGstP } = splitGst(netP + looseP, l.gstRate, gstInclusive);
    looseTotalP += looseP;
    subtotalP += paise(l.base) * qty;
    netTotalP += netP;
    taxableP += lineP;
    gstP += lineGstP;
    const g = groups.get(l.gstRate) ?? { taxable: 0, gst: 0 };
    g.taxable += lineP;
    g.gst += lineGstP;
    groups.set(l.gstRate, g);
  }
  const cgstP = gstType === 'INTRA_STATE' ? Math.floor(gstP / 2) : 0;
  const sgstP = gstType === 'INTRA_STATE' ? gstP - cgstP : 0;
  return {
    subtotal: rupees(subtotalP),
    itemDiscountTotal: rupees(subtotalP - netTotalP),
    gstInclusive,
    looseTotal: rupees(looseTotalP),
    taxable: rupees(taxableP),
    gstAmount: rupees(gstP),
    cgst: rupees(cgstP),
    sgst: rupees(sgstP),
    igst: gstType === 'INTER_STATE' ? rupees(gstP) : 0,
    grandTotal: rupees(taxableP + gstP),
    byRate: [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([rate, g]) => ({ rate, taxable: rupees(g.taxable), gst: rupees(g.gst) })),
  };
}

/** INTRA_STATE for Kerala (GSTIN starting with the company state code, or no GSTIN at all); INTER_STATE for any other state code. */
export function defaultGstType(customerGstin: string | null | undefined, companyStateCode = '32'): GstType {
  const code = (customerGstin ?? '').trim().slice(0, 2);
  return /^\d{2}$/.test(code) && code !== companyStateCode ? 'INTER_STATE' : 'INTRA_STATE';
}

/* ------------------------------------------------------------------------------------------------
 * Advance payment incentive. The prompt-payment discount is earned ONLY on the advance actually paid:
 *   advance_discount_amount = round2(advance_paid * rate / 100)
 *   balance_payable         = max(0, round2(grand_total - advance_paid - advance_discount_amount))
 * One paisa of rounding slack is allowed so "Full settlement" can reach exactly Rs. 0 (mirrors public.apply_advance).
 * ---------------------------------------------------------------------------------------------- */

const discountP = (advanceP: number, ratePct: number) => divRound(advanceP * paise(ratePct), 10000);

export type AdvanceFigures = {
  advancePaid: number;
  discount: number;
  balance: number;
  status: 'ADVANCE_PAID' | 'FULLY_PAID';
  /** True when this advance would be more than the order needs. */
  overpaid: boolean;
};

export function advanceFigures(grandTotal: number, alreadyPaid: number, add: number, ratePct: number): AdvanceFigures {
  const totalP = paise(grandTotal);
  const paidP = paise(alreadyPaid) + paise(add);
  const discP = discountP(paidP, ratePct);
  const rawP = totalP - paidP - discP;
  let balanceP = Math.max(0, rawP);
  if (balanceP <= 1) balanceP = 0;
  return {
    advancePaid: rupees(paidP),
    discount: rupees(discP),
    balance: rupees(balanceP),
    status: balanceP === 0 ? 'FULLY_PAID' : 'ADVANCE_PAID',
    overpaid: rawP < -1,
  };
}

/** The most that can still be collected as an additional advance without overpaying (the "Full settlement" amount). */
export function maxAdditionalAdvance(grandTotal: number, alreadyPaid: number, ratePct: number): number {
  const totalP = paise(grandTotal);
  const paidP = paise(alreadyPaid);
  // Never collect more than the order needs: the remainder must be >= 0 (the one-paisa slack above is for input, not for presets).
  const ok = (aP: number) => totalP - aP - discountP(aP, ratePct) >= 0;
  let a = Math.max(paidP, Math.floor((totalP * 10000) / (10000 + paise(ratePct))));
  while (ok(a + 1)) a += 1;
  while (a > paidP && !ok(a)) a -= 1;
  return rupees(Math.max(0, a - paidP));
}

/** Quick presets: a percentage of the order total as the advance (capped to what is still collectable), or full settlement. */
export function presetAdvance(grandTotal: number, alreadyPaid: number, ratePct: number, preset: 25 | 50 | 'FULL'): number {
  const room = maxAdditionalAdvance(grandTotal, alreadyPaid, ratePct);
  if (preset === 'FULL') return room;
  return Math.min(room, rupees(divRound(paise(grandTotal) * preset, 100)));
}

/** WhatsApp deep link. Numbers are stored as 10 digits; wa.me needs the country code. */
export function whatsappLink(phone: string | null | undefined, text: string): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  const withCountry = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${withCountry}?text=${encodeURIComponent(text)}`;
}
