// Shared (client + server) order types and labels. No server imports here. Digital Marketing never receives any of this.
import type { DiscountType, GstType, OrderTotals } from '@/lib/money';
import type { Segment } from '@/lib/customer-shared';
import { istDay } from '@/lib/ist-date';

export const ORDER_STATUSES = ['DRAFT', 'QUOTATION_SENT', 'PENDING_STOCK_CHECK', 'STOCK_VERIFIED', 'PI_LOCKED', 'ADVANCE_PAID', 'FULLY_PAID', 'CANCELLED'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const DOC_TYPES = ['DRAFT', 'QUOTATION', 'PI'] as const;
export type DocType = (typeof DOC_TYPES)[number];

export const STATUS_LABEL: Record<OrderStatus, string> = {
  DRAFT: 'Draft',
  QUOTATION_SENT: 'Sent',
  // The stock-check, PI and payment stages are no longer used (028); these label what is already on record.
  PENDING_STOCK_CHECK: 'Stock review (archived)',
  STOCK_VERIFIED: 'Stock review (archived)',
  PI_LOCKED: 'Proforma issued',
  ADVANCE_PAID: 'Advance paid',
  FULLY_PAID: 'Paid in full',
  CANCELLED: 'Cancelled',
};

export const DOC_TYPE_LABEL: Record<DocType, string> = { DRAFT: 'Draft', QUOTATION: 'Quotation', PI: 'Proforma invoice' };

export const isLockedStatus = (s: OrderStatus) => s === 'PI_LOCKED' || s === 'ADVANCE_PAID' || s === 'FULLY_PAID';
/** Not locked and not cancelled, so prices and discounts can still change. */
export const PRE_LOCK_STATUSES: readonly OrderStatus[] = ['DRAFT', 'QUOTATION_SENT', 'PENDING_STOCK_CHECK', 'STOCK_VERIFIED'];

/** A line saved at a rate that is no longer today's; `newRate` null = no longer offered. */
export type PriceDrift = { itemId: string; name: string; color: string | null; oldRate: number; newRate: number | null };
/** Statuses where the quantities on the document are the verified ones. */
export const usesVerifiedQty = (s: OrderStatus) => s === 'STOCK_VERIFIED' || isLockedStatus(s);
export const effectiveQty = (requested: number, verified: number | null, status: OrderStatus) => (usesVerifiedQty(status) ? (verified ?? requested) : requested);

/** How long a quotation's prices hold, counted from the day it was issued. Printed on the PDF. */
export const QUOTE_VALIDITY_DAYS = 15;
/** The last day of an issued quotation, as an instant. */
export const quoteValidUntil = (quotedAt: string): string => new Date(Date.parse(quotedAt) + QUOTE_VALIDITY_DAYS * 86_400_000).toISOString();
/** How a validity date reads: past it, within three days of it, or neither. Whole days in India. */
export function validityState(until: string, now = Date.now()): 'expired' | 'soon' | 'ok' {
  const last = istDay(new Date(until));
  if (last < istDay(new Date(now))) return 'expired';
  return last <= istDay(new Date(now + 3 * 86_400_000)) ? 'soon' : 'ok';
}
/** A customer can only pay with an account number or a UPI ID; a bank name alone prints nothing on a quotation. */
export const hasPaymentDetails = (bank: { accountNumber: string; upiId: string }): boolean => Boolean(bank.accountNumber.trim() || bank.upiId.trim());

/** A colour a stuck line can change to. No price: the server reads that when it is chosen. */
export type LineColour = { id: string; name: string; hex: string | null };

export type OrderLine = {
  id: string;
  productId: string | null;
  variantId: string | null;
  sku: string;
  name: string;
  color: string | null;
  imageUrl: string | null;
  requestedQty: number;
  verifiedQty: number | null;
  /** Quantity used for the document: verified once stock is verified, else requested. */
  qty: number;
  base: number;
  discountType: DiscountType | null;
  discountValue: number;
  netUnit: number;
  gstRate: number;
  lineTotal: number;
  /** Dealer-price lines of a product with a carton size (058); null everywhere else. */
  packQty: number | null;
  /** Today's percentage on a draft, the issued one afterwards. */
  loosePct: number;
  /** Stored on issued documents, today's rule on drafts. Not part of `lineTotal`. */
  looseSurcharge: number;
  /** Draft lines only: the product or chosen colour is currently out of stock (advance orders remain allowed). */
  outOfStock?: boolean;
  /** Draft lines only: the product or colour is inactive, unpublished, or removed from the catalogue (cannot be quoted). */
  unavailable?: boolean;
  /** On such a line: the product's other colours that can be ordered now and are not on this draft yet. */
  otherColours?: LineColour[];
  /** 068: present ONLY on Promotions clearance lines (tracks reserved pieces & remaining shelf stock). */
  isPromo?: boolean;
  promoReservedQty?: number;
  promoRemainingStock?: number;
};

export type OrderCustomer = {
  id: string;
  name: string;
  business: string | null;
  mobile: string;
  whatsapp: string | null;
  gstin: string | null;
  billing: string | null;
  shipping: string | null;
  segment: Segment;
};

export type OrderView = {
  id: string;
  docType: DocType;
  docNumber: string | null;
  status: OrderStatus;
  pricingTier: 'DP' | 'MRP';
  gstType: GstType;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  lockedAt: string | null;
  /** Issued quotations: the last day of their validity. */
  validUntil?: string | null;
  revisionOfId: string | null;
  revisionOfNumber: string | null;
  customer: OrderCustomer;
  items: OrderLine[];
  totals: OrderTotals;
  /** Who made it. Screen only: the PDF prints the salesperson to call instead. */
  madeBy?: string | null;
  /** Only an earlier PI can carry these (028 retired advances); shown on its page and PDF as recorded. */
  advance: { rate: number; paid: number; discount: number; balance: number };
};

export type OrderListRow = {
  id: string;
  docType: DocType;
  docNumber: string | null;
  status: OrderStatus;
  customerId: string;
  customerName: string;
  customerBusiness: string | null;
  itemCount: number;
  /** A saved rate is no longer today's (drafts and quotations, for people who create orders). */
  outdatedPrices?: boolean;
  /** Drafts: products that must be changed or removed before it can be sent. */
  blocked: number;
  /** The first product's photo. */
  imageUrl: string | null;
  /** Who made it, for the owner and managers. */
  madeBy: string | null;
  grandTotal: number;
  updatedAt: string;
  segment: Segment;
  mobile: string;
  whatsapp: string | null;
  town: string | null;
  /** The day the quotation or proforma invoice was issued. */
  issuedAt: string | null;
  /** Issued quotations: the last day of their validity. */
  validUntil: string | null;
};

/** A draft as the customer would receive it, for the on-screen preview. */
export type OrderPreview = {
  customerName: string;
  contact: string | null;
  isB2B: boolean;
  canCreate: boolean;
  items: OrderLine[];
  totals: OrderTotals;
  gstType: GstType;
  /** No GST number: nothing says which state they are in, so whoever finalises it chooses. */
  askDelivery: boolean;
  /** Nothing to pay into would be printed. Only the fact, never the details: `owner` can fill it in, `ask` tells the owner. */
  bankMissing: 'owner' | 'ask' | null;
  notes: string | null;
  /** Lines that must be removed first: no longer in the catalogue, or out of stock. */
  blocked: number;
};

/** What can still happen to an order in this status: Draft → Quotation → Revise / Cancel. An earlier PI is read-only. */
export function nextSteps(status: OrderStatus) {
  const oldStockCheck = status === 'PENDING_STOCK_CHECK' || status === 'STOCK_VERIFIED';
  return {
    canEdit: status === 'DRAFT',
    canQuote: status === 'DRAFT',
    canReopen: oldStockCheck,
    canRevise: status === 'QUOTATION_SENT',
    canCancel: status === 'DRAFT' || status === 'QUOTATION_SENT' || oldStockCheck,
    canEditNotes: status === 'DRAFT' || status === 'QUOTATION_SENT',
    hasPdf: status === 'QUOTATION_SENT' || isLockedStatus(status),
  };
}

export const B2B_QUOTE_REMINDER = 'Policy: share B2B quotations only for confirmed orders.';
