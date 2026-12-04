// Shared (client + server) customer constants and types. No server imports here.
import { BRAND_VIEW_LABEL, type BrandView } from '@/lib/catalogue-shared';
import type { GstHealth } from '@/lib/gst/types';

export const SEGMENTS = ['B2B_REGISTERED', 'B2B_UNREGISTERED', 'RETAIL', 'ARCHITECT_DESIGNER'] as const;
export type Segment = (typeof SEGMENTS)[number];

export const SEGMENT_LABEL: Record<Segment, string> = {
  B2B_REGISTERED: 'Dealer with GST',
  B2B_UNREGISTERED: 'Dealer without GST',
  RETAIL: 'Retail buyer',
  ARCHITECT_DESIGNER: 'Architect / designer',
};
/** Short badge text for the pill and tables. */
export const SEGMENT_SHORT: Record<Segment, string> = { B2B_REGISTERED: 'B2B', B2B_UNREGISTERED: 'B2B', RETAIL: 'Retail', ARCHITECT_DESIGNER: 'Architect' };

export const isB2B = (s: Segment) => s === 'B2B_REGISTERED' || s === 'B2B_UNREGISTERED';
/** Retail buyers and architects never get dealer price (DP). Enforced on the server by selecting MRP-only columns. */
export const isMrpOnlySegment = (s: Segment) => s === 'RETAIL' || s === 'ARCHITECT_DESIGNER';

/** Brand pools a customer can be shown (General is always included by the catalogue rules). */
export const SESSION_BRANDS = ['WESTLA', 'WONDERWOOD', 'BOTH'] as const satisfies readonly BrandView[];
export type SessionBrand = (typeof SESSION_BRANDS)[number];
export const SESSION_BRAND_LABEL: Record<SessionBrand, string> = { WESTLA: BRAND_VIEW_LABEL.WESTLA, WONDERWOOD: BRAND_VIEW_LABEL.WONDERWOOD, BOTH: 'Both brands' };

export type HealthStatus = GstHealth | 'NOT_CHECKED';

export const EVENT_TAG = 'DEC_2026_EXPO';

export const VISIT_CHANNELS = ['SHOWROOM', 'PHONE', 'EXPO', 'FIELD'] as const;
export type VisitChannel = (typeof VISIT_CHANNELS)[number];
export const CHANNEL_LABEL: Record<VisitChannel, string> = { SHOWROOM: 'Showroom', PHONE: 'Phone call', EXPO: 'Expo', FIELD: 'Field visit' };

/** sessionStorage key: a new caller's mobile goes to the quick-capture form this way, never in a URL. */
export const PREFILL_MOBILE_KEY = 'indfurn_prefill_mobile';

export type CustomerMatch = {
  id: string;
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

export type ActiveCustomer = {
  customerId: string;
  visitId: string;
  full_name: string;
  business_name: string | null;
  segment: Segment;
  gst_health_status: HealthStatus;
};

/** One of a caller's recent documents on the phone-order card. No money: status and size only. */
export type CallerOrder = { id: string; doc_number: string | null; status: OrderStatusName; item_count: number; created_at: string };
type OrderStatusName = 'DRAFT' | 'QUOTATION_SENT' | 'PENDING_STOCK_CHECK' | 'STOCK_VERIFIED' | 'PI_LOCKED' | 'ADVANCE_PAID' | 'FULLY_PAID' | 'CANCELLED';

/** What "Who's calling?" shows once a caller is matched. Empty for people without order access (RLS). */
export type CallerSummary = { openDraft: { id: string; itemCount: number } | null; recent: CallerOrder[] };

/** WhatsApp link for a stored 10-digit Indian mobile (wa.me needs the country code, no +). */
export const whatsappHref = (mobile: string) => `https://wa.me/91${mobile.replace(/[^0-9]/g, '').slice(-10)}`;
