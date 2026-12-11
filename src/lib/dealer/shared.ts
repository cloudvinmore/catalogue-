// Dealer portal constants and types shared by server and browser (no server imports).
import { BRAND_DISPLAY } from '@/lib/catalogue-shared';
import { BRANDS, type Brand } from '@/lib/types';

/**
 * Bump when the wording changes, with the date: every dealer is then asked to accept again before using the app.
 * dealer_accept_terms (030) stores the number and takes 1 to 1000.
 */
export const DEALER_TERMS_VERSION = 2;
export const DEALER_TERMS_UPDATED = '11 December 2026';
export const DEALER_TERMS_TITLE = 'INDFURN Dealer Portal\u00a0— Terms of Access & Confidentiality Agreement';
export const DEALER_TERMS_ACCEPT = 'I have read and agree to the INDFURN Dealer Terms of Access & Confidentiality Agreement';
export const DEALER_TERMS: readonly { title: string; body: string }[] = [
  {
    title: 'Strict confidentiality and non-disclosure',
    body: 'All product pricing, commercial terms, catalogues and designs are confidential property of INDFURN. They may never be shared, forwarded, published or disclosed to competitors or unauthorised third parties.',
  },
  {
    title: 'Single-device binding and account security',
    body: 'Each dealer login is permanently bound to one authorised device, until INDFURN or your firm’s owner issues a re-install code. Sharing credentials, bypassing device locks or attempting unauthorised API or data extraction is strictly prohibited.',
  },
  {
    title: 'Watermarking, traceability and activity audit',
    body: 'Every priced view carries a watermark that identifies your firm and mobile number. Access attempts, enquiries, lookbook exports and complaints are logged for security and service compliance.',
  },
  {
    title: 'Pricing policies and indicative quotes',
    body: 'Displayed prices (SRP, Dealer Price or Markup) are governed by the policy INDFURN assigns. They remain subject to final written confirmation, availability and applicable GST.',
  },
  {
    title: 'Dealer team responsibility',
    body: 'The dealer owner is fully accountable for every team account invited under the firm, and must promptly deactivate departed staff and reset lost devices.',
  },
  {
    title: 'Suspension and immediate revocation',
    body: 'INDFURN reserves the right to change pricing visibility, revoke device access or end portal access immediately and without prior notice, in the event of a policy breach or suspected data leakage.',
  },
];

/** No I, O, 0 or 1: codes are read off one screen and typed on another. */
export const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const INVITE_CODE_LENGTH = 10;
export const INVITE_TOKEN_LENGTH = 6;

/** Typed or pasted codes may carry spaces, dashes or lower case. Null when it cannot be one. */
export function normalizeInviteValue(raw: string, length: number): string | null {
  const value = raw.toUpperCase().replace(/[\s-]/g, '');
  return value.length === length && [...value].every((c) => INVITE_ALPHABET.includes(c)) ? value : null;
}

export const invitePath = (code: string) => `/dealer/join/${code}`;

export const DEALER_STATUSES = ['PENDING', 'ACTIVE', 'SUSPENDED', 'REVOKED'] as const;
export type DealerStatus = (typeof DEALER_STATUSES)[number];
export const DEALER_STATUS_LABEL: Record<DealerStatus, string> = { PENDING: 'Pending', ACTIVE: 'Active', SUSPENDED: 'Suspended', REVOKED: 'Revoked' };

/** Dealers may be given any mix of brands (General is only pre-ticked). */
export const DEALER_BRANDS: { value: Brand; label: string }[] = BRANDS.map((b) => ({ value: b, label: BRAND_DISPLAY[b].name }));
export const brandNames = (brands: readonly string[]) =>
  DEALER_BRANDS.filter((b) => brands.includes(b.value))
    .map((b) => b.label)
    .join(', ');

/** Price options (031). NO_PRICE is the default; DP is granted by the INDFURN owner only. */
export const PRICE_POLICIES = ['NO_PRICE', 'SRP', 'DP', 'MARKUP'] as const;
export type PricePolicy = (typeof PRICE_POLICIES)[number];
/** Wording on /admin/dealers. */
export const PRICE_POLICY_LABEL: Record<PricePolicy, string> = {
  NO_PRICE: 'No prices',
  SRP: 'SRP (GST included)',
  DP: 'Dealer price (+ GST)',
  MARKUP: 'Dealer price plus a markup (+ GST)',
};
/** Wording on the dealer's own team page: never says what their own price is built from. */
export const STAFF_PRICE_LABEL: Record<PricePolicy, string> = { ...PRICE_POLICY_LABEL, MARKUP: 'Your price plus a markup (+ GST)' };
export const MARKUP_LIMITS = { min: 1, max: 500 } as const;
export const MAX_SEATS = 20;

export type DealerDevice = { ua_summary: string | null; bound_at: string };
export type DealerStaff = {
  id: string;
  code: string;
  name: string;
  mobile: string | null;
  approval_status: 'APPROVED' | 'PENDING' | 'REJECTED';
  is_active: boolean;
  activated_at: string | null;
  device: DealerDevice | null;
};
/** Shape of dealer_list_team(): the firm login's view of its own team. */
export type DealerTeam = {
  options: PricePolicy[];
  max_sub_users: number;
  seats_used: number;
  seats_requested: number | null;
  /** `avatar_path` and `photo_folder` are Storage paths in staff-avatars (038). */
  staff: (DealerStaff & { blocked: boolean; policy: PricePolicy; markup_pct: number | null; avatar_path?: string | null; photo_folder?: string })[];
  invites: { name: string; mobile: string; expires_at: string }[];
};

export type InviteKind = 'OWNER' | 'STAFF' | 'REINSTALL';

/** What a dealer may know about their own firm (SQL: my_dealer_context). */
export type DealerContext = {
  me: {
    code: string;
    full_name: string;
    mobile: string | null;
    role: 'dealer_owner' | 'dealer_staff';
    terms_version: number | null;
    terms_accepted_at: string | null;
    activated_at: string | null;
    /** This login's own photo: a Storage path in staff-avatars, signed before use (038). */
    avatar_url?: string | null;
    /** Where that photo is uploaded to (038). */
    photo_folder?: string;
  };
  /** The firm's logo, city and address are set by INDFURN; a dealer only reads them (038). */
  org: { dealer_code: string; firm: string; allowed_brands: Brand[]; max_sub_users: number; firm_logo_path?: string | null; firm_city?: string | null; firm_address?: string | null };
  salesperson: { name: string; phone: string | null } | null;
};

/** The login a catalogue reference belongs to (`traceDealerRefCode`). */
export type TracedAccount = { code: string; name: string; firm: string; mobile: string | null; role: 'Firm login' | 'Team login'; status: string };

/** Shape of admin_list_dealers(). */
export type DealerRecord = {
  id: string;
  dealer_code: string;
  firm: string;
  status: DealerStatus;
  contact_name: string | null;
  mobile: string | null;
  allowed_brands: Brand[];
  salesperson_id: string | null;
  max_sub_users: number;
  seats_requested: number | null;
  pricing: { policy: PricePolicy; markup_pct: number | null } | null;
  staff: DealerStaff[];
  created_at: string;
  approved_at: string | null;
  status_changed_at: string | null;
  owner: {
    id: string;
    approval_status: 'APPROVED' | 'PENDING' | 'REJECTED';
    activated_at: string | null;
    device: DealerDevice | null;
  } | null;
};
export type DealerBlock = {
  id: number;
  employee_code: string | null;
  full_name: string | null;
  firm: string | null;
  reason: 'other_device' | 'no_key' | 'unregistered_session' | 'shared_not_allowed';
  ua_summary: string | null;
  ip_hint: string | null;
  created_at: string;
};
/** One logged enquiry (032), as INDFURN reads it on the dealer's card. Price-free. */
export type DealerEnquiryRow = {
  id: string;
  at: string;
  by: string;
  target: 'SALESPERSON' | 'DEALER_OWNER';
  lines: string[];
};

export type DealerOverview = { dealers: DealerRecord[]; salespeople: { id: string; name: string }[]; blocks: DealerBlock[] };

/** A dealer firm as INDFURN media people see it (SQL: marketing_list_dealer_firms): branding only, never anything commercial. */
export type DealerBrandingFirm = {
  id: string;
  dealer_code: string;
  name: string;
  city: string | null;
  address: string | null;
  logo_path: string | null;
  status: 'ACTIVE' | 'SUSPENDED';
  allowed_brands: Brand[];
  created_at: string;
  logoUrl: string | null;
};

/** An invite as shown once to the person who made it. The token is never part of the link or the WhatsApp text. */
export type IssuedInvite = { code: string; token: string; expiresAt: string; mobile: string; firm: string };
