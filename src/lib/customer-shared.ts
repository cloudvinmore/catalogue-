// Shared (client + server) customer constants and types. No server imports here.
import { BRAND_VIEW_LABEL, type BrandView } from '@/lib/catalogue-shared';
import { GSTIN_RE, type GstHealth } from '@/lib/gst/types';

export const SEGMENTS = ['B2B_REGISTERED', 'B2B_UNREGISTERED', 'RETAIL', 'ARCHITECT_DESIGNER'] as const;
export type Segment = (typeof SEGMENTS)[number];

export const SEGMENT_LABEL: Record<Segment, string> = {
  B2B_REGISTERED: 'Dealer with GST',
  B2B_UNREGISTERED: 'Dealer without GST',
  RETAIL: 'Retail buyer',
  ARCHITECT_DESIGNER: 'Architect / designer',
};
/** Short badge text for the pill and tables. */
export const SEGMENT_SHORT: Record<Segment, string> = { B2B_REGISTERED: 'Dealer', B2B_UNREGISTERED: 'Dealer', RETAIL: 'Retail buyer', ARCHITECT_DESIGNER: 'Architect' };

/** The three kinds of customer people choose between; whether a dealer's GST number is on record is a separate fact. */
export const CUSTOMER_TYPES = ['dealer', 'retail', 'architect'] as const;
export type CustomerType = (typeof CUSTOMER_TYPES)[number];
export const CUSTOMER_TYPE_LABEL: Record<CustomerType, string> = { dealer: 'Dealer', retail: 'Retail buyer', architect: 'Architect / designer' };
export const TYPE_SEGMENTS: Record<CustomerType, Segment[]> = { dealer: ['B2B_REGISTERED', 'B2B_UNREGISTERED'], retail: ['RETAIL'], architect: ['ARCHITECT_DESIGNER'] };
/** Saved as a dealer with GST, but without the number. */
/** Who may have a GST number saved: everyone but a retail buyer. Saving one never changes the customer type, which decides prices. */
export const takesGstin = (segment: Segment) => segment !== 'RETAIL';

export const isGstMissing = (segment: Segment, gstin: string | null | undefined) => segment === 'B2B_REGISTERED' && !gstin;

/** Only a dealer (B2B) customer is ever shown or quoted dealer price (DP). */
export const isB2B = (s: Segment) => s === 'B2B_REGISTERED' || s === 'B2B_UNREGISTERED';
/** Everyone who is not B2B (retail buyers, architects) is MRP only: DP is never selected, sent, switched on or quoted for them. */
export const isMrpOnlySegment = (s: Segment) => !isB2B(s);

/** What the price rule is, in the words staff read on the customer type cards and chips. */
export const SEGMENT_PRICE_NOTE: Record<Segment, string> = {
  B2B_REGISTERED: 'B2B · MRP & DP',
  B2B_UNREGISTERED: 'B2B · MRP & DP',
  RETAIL: 'MRP only · DP locked',
  ARCHITECT_DESIGNER: 'MRP only · DP locked',
};

/**
 * The catalogue a visit is presented with, chosen when the customer is added or the visit starts, and kept for the whole visit
 * (customer_visits.brand_presented). One brand shows only that brand; BOTH is all three. Same for every customer type.
 */
export const SESSION_BRANDS = ['WESTLA', 'WONDERWOOD', 'GENERAL', 'BOTH'] as const satisfies readonly BrandView[];
export type SessionBrand = (typeof SESSION_BRANDS)[number];
export const SESSION_BRAND_LABEL: Record<SessionBrand, string> = {
  WESTLA: BRAND_VIEW_LABEL.WESTLA,
  WONDERWOOD: BRAND_VIEW_LABEL.WONDERWOOD,
  GENERAL: BRAND_VIEW_LABEL.GENERAL,
  BOTH: 'All brands',
};

/** Cookie that names the active visit (signed, HttpOnly). Its name lives here so the middleware can tell a visit is open. */
export const VISIT_COOKIE = 'indfurn_visit';

export type HealthStatus = GstHealth | 'NOT_CHECKED';

export const EVENT_TAG = 'DEC_2026_EXPO';

export const VISIT_CHANNELS = ['SHOWROOM', 'PHONE', 'EXPO', 'FIELD'] as const;
export type VisitChannel = (typeof VISIT_CHANNELS)[number];
export const CHANNEL_LABEL: Record<VisitChannel, string> = { SHOWROOM: 'Showroom', PHONE: 'Phone call', EXPO: 'Expo', FIELD: 'Site visit' };

/** sessionStorage key: a new caller's mobile goes to the quick-capture form this way, never in a URL. */
export const PREFILL_MOBILE_KEY = 'indfurn_prefill_mobile';

export type CustomerMatch = {
  id: string;
  /**
   * False = a colleague's customer, found by their exact mobile or GSTIN (048). Only their identity is known here: no visit
   * count, dates, interests or orders. Starting a visit with them makes them this person's customer too.
   */
  own: boolean;
  /** Set when starting a visit would be refused. */
  lock: VisitLock | null;
  matchedBy: 'gstin' | 'mobile';
  full_name: string;
  business_name: string | null;
  mobile_number: string;
  gstin: string | null;
  segment: Segment;
  gst_health_status: HealthStatus;
  visit_count: number;
  last_visited_at: string;
  default_brand_view: BrandView;
  interested_categories: string[];
  interested_products: { id: string; name: string }[];
  draft_count: number;
  /** Their open draft, when the viewer may see orders. */
  openDraftId: string | null;
};

/** One customer of the name search and of the recent list (Quick Attend). No money and no GSTIN. */
export type CustomerSearchRow = { id: string; name: string; business: string | null; mobile: string; segment: Segment; last_visited_at: string; /** The catalogue last chosen for them. */ brand: SessionBrand; visit_count: number; caller: CallerSummary | null; lock: VisitLock | null };

export type ActiveCustomer = {
  customerId: string;
  visitId: string;
  /** The catalogue this visit is locked to (read from customer_visits.brand_presented, never from a cookie or ?brand=). */
  brand: BrandView;
  full_name: string;
  business_name: string | null;
  segment: Segment;
  gst_health_status: HealthStatus;
};

/** Someone else, or this person's other device, holds the customer's open visit (037). */
export type VisitLock = { visitId: string; handlerName: string; own: boolean };

export const visitLockLabel = (lock: VisitLock) => (lock.own ? 'Open on your other device' : `With ${lock.handlerName}`);
export const visitLockNote = (lock: VisitLock) => (lock.own ? 'Finish there first, on your other device.' : `Request a handover from ${lock.handlerName}.`);

/** The lock refusals the visit functions raise, in showroom words; null for any other database error. */
export function visitLockMessage(error: { message?: string } | null | undefined): string | null {
  const message = error?.message ?? '';
  if (message.startsWith('CUSTOMER_LOCKED_OTHER_DEVICE:')) return message.slice('CUSTOMER_LOCKED_OTHER_DEVICE:'.length);
  if (message.startsWith('CUSTOMER_LOCKED:')) return `${message.slice('CUSTOMER_LOCKED:'.length) || 'A colleague'} is currently assisting this customer. Please request a handover.`;
  return null;
}

/** One of a caller's recent documents on the phone-order card. No money: status and size only. */
export type CallerOrder = { id: string; doc_number: string | null; status: OrderStatusName; item_count: number; created_at: string };
type OrderStatusName = 'DRAFT' | 'QUOTATION_SENT' | 'PENDING_STOCK_CHECK' | 'STOCK_VERIFIED' | 'PI_LOCKED' | 'ADVANCE_PAID' | 'FULLY_PAID' | 'CANCELLED';

/** What "Who's calling?" shows once a caller is matched. Empty for people without order access (RLS). */
export type CallerSummary = { openDraft: { id: string; itemCount: number } | null; recent: CallerOrder[] };

/** "98470 12345" */
export const formatMobile = (mobile: string) => mobile.replace(/^(\d{5})(\d{5})$/, '$1 $2');

/** WhatsApp link for a stored 10-digit Indian mobile (wa.me needs the country code, no +). */
export const whatsappHref = (mobile: string) => `https://wa.me/91${mobile.replace(/[^0-9]/g, '').slice(-10)}`;

/** What was typed into a customer search: a mobile (+91, spaces and a leading 0 dropped), a GSTIN, or a name. */
export function readCustomerQuery(query: string): { kind: 'mobile' | 'gstin' | 'name' | 'none'; value: string } {
  const text = query.trim();
  const compact = text.replace(/[\s-]/g, '');
  const digits = compact.replace(/^\+91/, '').replace(/^0/, '');
  if (/^\d{10}$/.test(digits)) return { kind: 'mobile', value: digits };
  if (GSTIN_RE.test(compact.toUpperCase())) return { kind: 'gstin', value: compact.toUpperCase() };
  return text.length >= 2 ? { kind: 'name', value: text.slice(0, 60) } : { kind: 'none', value: '' };
}
