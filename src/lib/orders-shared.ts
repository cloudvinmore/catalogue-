// Shared (client + server) order types and labels. No server imports here. Warehouse never receives any of this.
import type { DiscountType, GstType, OrderTotals } from '@/lib/money';
import type { Segment } from '@/lib/customer-shared';

export const ORDER_STATUSES = ['DRAFT', 'QUOTATION_SENT', 'PENDING_STOCK_CHECK', 'STOCK_VERIFIED', 'PI_LOCKED', 'ADVANCE_PAID', 'FULLY_PAID', 'CANCELLED'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const DOC_TYPES = ['DRAFT', 'QUOTATION', 'PI'] as const;
export type DocType = (typeof DOC_TYPES)[number];

export const STATUS_LABEL: Record<OrderStatus, string> = {
  DRAFT: 'Draft',
  QUOTATION_SENT: 'Quotation',
  PENDING_STOCK_CHECK: 'Checking stock',
  STOCK_VERIFIED: 'Stock verified',
  PI_LOCKED: 'PI locked',
  ADVANCE_PAID: 'Advance paid',
  FULLY_PAID: 'Paid in full',
  CANCELLED: 'Cancelled',
};

export const DOC_TYPE_LABEL: Record<DocType, string> = { DRAFT: 'Draft', QUOTATION: 'Quotation', PI: 'Proforma invoice' };

export const isLockedStatus = (s: OrderStatus) => s === 'PI_LOCKED' || s === 'ADVANCE_PAID' || s === 'FULLY_PAID';
/** Drafts, quotations and PIs still in stock check: not locked and not cancelled, so prices and discounts can still change. */
export const PRE_LOCK_STATUSES: readonly OrderStatus[] = ['DRAFT', 'QUOTATION_SENT', 'PENDING_STOCK_CHECK', 'STOCK_VERIFIED'];

/** A line saved at a rate that is no longer today's; `newRate` null = no longer offered. */
export type PriceDrift = { itemId: string; name: string; color: string | null; oldRate: number; newRate: number | null };
/** Statuses where the quantities on the document are the verified ones. */
export const usesVerifiedQty = (s: OrderStatus) => s === 'STOCK_VERIFIED' || isLockedStatus(s);
export const canCollectAdvance = (s: OrderStatus) => s === 'PI_LOCKED' || s === 'ADVANCE_PAID';
export const effectiveQty = (requested: number, verified: number | null, status: OrderStatus) => (usesVerifiedQty(status) ? (verified ?? requested) : requested);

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
};

export type PaymentVerificationStatus = 'PENDING' | 'VERIFIED' | 'REJECTED';

export type DespatchPassStatus = 'READY_FOR_PACKING' | 'PACKING' | 'LOADED_GATE_PASS_ISSUED' | 'EXITED_GATE';

export const DESPATCH_STATUS_LABEL: Record<DespatchPassStatus, string> = {
  READY_FOR_PACKING: 'Ready to load',
  PACKING: 'Packing',
  LOADED_GATE_PASS_ISSUED: 'Gate pass issued',
  EXITED_GATE: 'Exited gate',
};

export type PaymentRow = {
  id: string;
  mode: 'PAYMENT_LINK' | 'CASH' | 'BANK_TRANSFER';
  amount: number;
  reference: string | null;
  utr: string | null;
  method: string | null;
  at: string;
  verifiedStatus: PaymentVerificationStatus;
  verifiedByName: string | null;
  verifiedAt: string | null;
  verificationNote: string | null;
};

export type OrderDespatchSummary = {
  passId: string;
  passNumber: string;
  status: DespatchPassStatus;
  vehicleNumber: string | null;
  issuedAt: string | null;
  exitedAt: string | null;
};

export type PendingPaymentItem = {
  paymentId: string;
  orderId: string;
  docNumber: string;
  orderStatus: OrderStatus;
  customerName: string;
  customerBusiness: string | null;
  mode: PaymentRow['mode'];
  amount: number;
  reference: string | null;
  utr: string | null;
  method: string | null;
  recordedByName: string | null;
  recordedAt: string;
  verifiedStatus: PaymentVerificationStatus;
  verifiedByName: string | null;
  verifiedAt: string | null;
  verificationNote: string | null;
};

export type VerifiedPiExportRow = {
  piNumber: string;
  piStatus: OrderStatus;
  lockedAt: string | null;
  customerName: string;
  customerBusiness: string | null;
  customerGstin: string | null;
  grandTotal: number;
  verifiedAmount: number;
  advancePaid: number;
  balancePayable: number;
  latestMode: string;
  latestReference: string;
  verifiedAt: string | null;
  verifiedBy: string | null;
  despatchPassNumber: string | null;
  despatchStatus: string | null;
};

export type LinkRow = {
  id: string;
  shortUrl: string | null;
  amount: number;
  status: 'ACTIVE' | 'PAID' | 'EXPIRED' | 'CANCELLED';
  expiresAt: string;
  createdAt: string;
  gateway: 'RAZORPAY' | 'CASHFREE' | 'MOCK';
  utr: string | null;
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

export type OrderClaimSummary = {
  id: string;
  claimType: string;
  status: string;
  skuScanned: string | null;
  productName: string | null;
  quantity: number;
  notes: string | null;
  loggedByName: string | null;
  createdAt: string;
};

export type OrderView = {
  id: string;
  docType: DocType;
  docNumber: string | null;
  status: OrderStatus;
  pricingTier: 'DP' | 'MRP';
  gstType: GstType;
  notes: string | null;
  stockNotes: string | null;
  createdAt: string;
  updatedAt: string;
  lockedAt: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
  deliveredAt: string | null;
  deliveredBy: string | null;
  revisionOfId: string | null;
  revisionOfNumber: string | null;
  customer: OrderCustomer;
  items: OrderLine[];
  totals: OrderTotals;
  advance: { rate: number; paid: number; discount: number; balance: number; mode: PaymentRow['mode'] | null };
  payments: PaymentRow[];
  links: LinkRow[];
  despatchPass: OrderDespatchSummary | null;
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
  grandTotal: number;
  balance: number;
  deliveredAt: string | null;
  updatedAt: string;
};

/** Which output path is open for an order in this status. */
export function nextSteps(status: OrderStatus, deliveredAt?: string | null) {
  const isDelivered = Boolean(deliveredAt);
  return {
    canEdit: status === 'DRAFT',
    canQuote: status === 'DRAFT',
    canRequestStock: status === 'DRAFT',
    isStockCheck: status === 'PENDING_STOCK_CHECK',
    canLock: status === 'STOCK_VERIFIED',
    canRevise: status === 'QUOTATION_SENT' || status === 'PI_LOCKED',
    canCancel: !isDelivered && (status === 'DRAFT' || status === 'QUOTATION_SENT' || status === 'PENDING_STOCK_CHECK' || status === 'STOCK_VERIFIED' || status === 'PI_LOCKED'),
    hasPdf: status === 'QUOTATION_SENT' || isLockedStatus(status),
    canCollect: canCollectAdvance(status),
    canMarkDelivered: isLockedStatus(status) && !isDelivered,
    isDelivered,
  };
}

export const B2B_QUOTE_REMINDER = 'Policy reminder: avoid sharing B2B quotations unless the order is confirmed.';
