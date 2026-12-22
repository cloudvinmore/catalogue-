// Dealer complaints (033): wording and shapes shared by the dealer app, the staff screens and the pickup page.
import { PERMISSION_LABEL, type OpsDuty } from '@/lib/auth/permissions';

export const COMPLAINT_STATUSES = ['REGISTERED', 'AWAITING_INSPECTION', 'INSPECTED', 'APPROVED', 'REJECTED', 'PICKED_UP', 'CLOSED'] as const;
export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number];
/** What the office can approve today (046). Rejecting is the sixth decision. */
export const COMPLAINT_DECISIONS = ['RETURN', 'REPLACEMENT', 'REPAIR_SERVICE', 'TECHNICAL_GUIDANCE', 'SPARE_SUPPLY'] as const;
/** What a stored row can hold: today's five, plus the two that 033 offered and 046 keeps readable. */
export type ComplaintDecision = (typeof COMPLAINT_DECISIONS)[number] | 'SERVICE' | 'CREDIT_NOTE';
export const RECOMMENDATIONS = [...COMPLAINT_DECISIONS, 'REJECT'] as const;
export type Recommendation = ComplaintDecision | 'REJECT';

export const SERVICE_MODES = ['ON_SITE', 'OFF_SITE'] as const;
export type ServiceMode = (typeof SERVICE_MODES)[number];
export const SERVICE_MODE_LABEL: Record<ServiceMode, string> = { ON_SITE: 'On-site', OFF_SITE: 'Off-site' };
export const CHARGE_MODES = ['PAID', 'FOC'] as const;
export type ChargeMode = (typeof CHARGE_MODES)[number];
export const CHARGE_MODE_LABEL: Record<ChargeMode, string> = { PAID: 'Paid', FOC: 'FOC (Free of Charge)' };
/** Internal (046): never rendered on a dealer screen. */
export const PRIORITIES = ['NORMAL', 'HIGH'] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABEL: Record<Priority, string> = { NORMAL: 'Normal', HIGH: 'High' };
/** "On-site · FOC (Free of Charge)", or nothing. Dealer-safe. */
export function decisionTerms(serviceMode: ServiceMode | null | undefined, chargeMode: ChargeMode | null | undefined): string | null {
  const parts = [serviceMode ? SERVICE_MODE_LABEL[serviceMode] : null, chargeMode ? CHARGE_MODE_LABEL[chargeMode] : null].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

export const MAX_COMPLAINT_PHOTOS = 3;
export const COMPLAINT_BUCKET = 'complaint-media';

/** What the dealer reads on the timeline. */
export const DEALER_STATUS_TEXT: Record<ComplaintStatus, string> = {
  REGISTERED: 'Registered',
  AWAITING_INSPECTION: 'Awaiting assessment',
  INSPECTED: 'Assessment complete',
  APPROVED: 'Approved',
  REJECTED: 'Not approved',
  PICKED_UP: 'Picked up',
  CLOSED: 'Closed',
};
/** Staff wording. */
export const STAFF_STATUS_TEXT: Record<ComplaintStatus, string> = {
  ...DEALER_STATUS_TEXT,
  INSPECTED: 'Assessment complete · awaiting approval',
};
export const DECISION_LABEL: Record<ComplaintDecision, string> = {
  RETURN: 'Return',
  REPLACEMENT: 'Replacement',
  REPAIR_SERVICE: 'Repair & service',
  TECHNICAL_GUIDANCE: 'Technical guidance',
  SPARE_SUPPLY: 'Spare parts supply',
  SERVICE: 'Repair & service', // 033's wording for the same work, read-only since 046
  CREDIT_NOTE: 'Credit note',
};
export const RECOMMENDATION_LABEL: Record<Recommendation, string> = { ...DECISION_LABEL, REJECT: 'Decline' };
/** These approvals need something collected, so they get a pickup QR. */
export const needsPickup = (decision: string | null) => decision === 'RETURN' || decision === 'REPLACEMENT' || decision === 'SERVICE';

/** Approvals where goods change hands, so the ticket has a handover voucher (047; SQL: get_complaint_voucher_data). */
export const hasVoucher = (status: ComplaintStatus, decision: ComplaintDecision | null) =>
  (status === 'APPROVED' || status === 'PICKED_UP' || status === 'CLOSED') && decision !== null && decision !== 'TECHNICAL_GUIDANCE' && decision !== 'CREDIT_NOTE';

/** The short word on a list card, where the full status text would not fit beside the number and date. */
export const CARD_STATUS_TEXT: Record<ComplaintStatus, string> = {
  REGISTERED: 'Registered',
  AWAITING_INSPECTION: 'Assessment',
  INSPECTED: 'Assessment complete',
  APPROVED: 'Approved',
  REJECTED: 'Not approved',
  PICKED_UP: 'Picked up',
  CLOSED: 'Closed',
};
export const STAFF_CARD_STATUS_TEXT: Record<ComplaintStatus, string> = { ...CARD_STATUS_TEXT, INSPECTED: 'Awaiting approval' };

/** The five stages of a complaint, on the stepper, the dealer's list filters and the staff overview strip. */
export const COMPLAINT_STAGES = [
  { key: 'registration', label: 'Registration', statuses: ['REGISTERED'] },
  { key: 'assessment', label: 'Assessment', statuses: ['AWAITING_INSPECTION'] },
  { key: 'approval', label: 'Approval', statuses: ['INSPECTED'] },
  { key: 'resolution', label: 'Resolution', statuses: ['APPROVED', 'PICKED_UP'] },
  { key: 'closure', label: 'Closure', statuses: ['CLOSED', 'REJECTED'] },
] as const satisfies readonly { key: string; label: string; statuses: readonly ComplaintStatus[] }[];

/** The list filters: everything, or one stage. A complaint that was not approved is finished, so it sits under Closure. */
export const COMPLAINT_FILTERS = [{ key: 'all', label: 'All', statuses: null }, ...COMPLAINT_STAGES] as const;
export type ComplaintFilter = (typeof COMPLAINT_FILTERS)[number];

// Links and bookmarks from before the stages had their names still land in the right one.
const OLD_FILTER_KEYS: Record<string, ComplaintFilter['key']> = {
  registered: 'registration',
  new: 'registration',
  inspection: 'assessment',
  inspect: 'assessment',
  office: 'approval',
  approved: 'resolution',
  'picked-up': 'resolution',
  decided: 'closure',
  closed: 'closure',
};

export function parseComplaintFilter(raw: unknown): ComplaintFilter {
  const key = typeof raw === 'string' ? (OLD_FILTER_KEYS[raw] ?? raw) : '';
  return COMPLAINT_FILTERS.find((f) => f.key === key) ?? COMPLAINT_FILTERS[0];
}
export const matchesFilter = (filter: ComplaintFilter, status: ComplaintStatus) => !filter.statuses || (filter.statuses as readonly ComplaintStatus[]).includes(status);

export type StepState = 'done' | 'current' | 'upcoming' | 'rejected';
export type ProgressStep = { key: (typeof COMPLAINT_STAGES)[number]['key']; label: string; state: StepState };

/** The two dealer-safe milestones after a pickup (047). */
type Milestones = { received_at?: string | null; credit_note_ref?: string | null };

const milestoneText = (status: ComplaintStatus, m: Milestones): string | null => {
  if (status === 'PICKED_UP' && m.received_at) return 'Received at warehouse';
  if (status === 'CLOSED' && m.credit_note_ref) return 'Credit note issued · Closed';
  return null;
};

/** The status pill on a dealer's complaint. */
export const dealerStatusText = (status: ComplaintStatus, m: Milestones) => milestoneText(status, m) ?? DEALER_STATUS_TEXT[status];
/** The status pill on the staff complaint page. */
export const staffStatusText = (status: ComplaintStatus, m: Milestones) => milestoneText(status, m) ?? STAFF_STATUS_TEXT[status];

/**
 * The horizontal track: Registration, Assessment, Approval, Resolution, Closure, the same for every decision (a pickup, a repair,
 * guidance and a spare part are all Resolution). One that was not approved has no Resolution: it goes from "Not approved" to Closure.
 * A closed complaint with no decision was not approved: that is the only way to close one without it.
 */
export function progressSteps(status: ComplaintStatus, decision: ComplaintDecision | null): ProgressStep[] {
  const rejected = status === 'REJECTED' || (status === 'CLOSED' && !decision);
  const stages = COMPLAINT_STAGES.filter((s) => !rejected || s.key !== 'resolution');
  // A rejected complaint is waiting to be closed; a closed one is past every stage.
  const now = status === 'CLOSED' ? stages.length : stages.findIndex((s) => (s.statuses as readonly ComplaintStatus[]).includes(status));
  return stages.map((s, i) => {
    const notApproved = rejected && s.key === 'approval';
    return { key: s.key, label: notApproved ? 'Not approved' : s.label, state: notApproved ? 'rejected' : i < now ? 'done' : i === now ? 'current' : 'upcoming' };
  });
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const istDay = (d: Date) => Math.floor((d.getTime() + IST_OFFSET_MS) / 86_400_000);
const istYear = (d: Date) => new Date(d.getTime() + IST_OFFSET_MS).getUTCFullYear();

/** "Today", "Yesterday", "3 days ago", then "12 Nov" (with the year once it is not this one). Indian time. */
export function complaintDate(iso: string, now = new Date()): string {
  const then = new Date(iso);
  const days = istDay(now) - istDay(then);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: istYear(then) === istYear(now) ? undefined : 'numeric', timeZone: 'Asia/Kolkata' }).format(then);
}

export const complaintStamp = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(iso));

/** One card on a complaint list. Dealer-safe by shape: there is no field for anything from an inspection. */
export type ComplaintTicket = {
  id: string;
  href: string;
  tokenNo: string;
  status: ComplaintStatus;
  statusText: string;
  createdAt: string;
  item: string | null;
  /** Staff lists only: which dealer. */
  firm?: string;
  dealerCode?: string | null;
  preview: string | null;
  hasVoice: boolean;
  photoCount: number;
  thumbUrl: string | null;
  /** Staff lists only (040): who to ring about it, and who is ringing. Never set on a dealer screen. */
  contact?: { name: string | null; mobile: string | null; staffName: string; priority?: Priority | null };
};

/** How a ticket number is written wherever a person reads it. */
export const ticketLabel = (tokenNo: string) => `Ticket # ${tokenNo}`;

export const telHref = (mobile: string) => `tel:${mobile.replace(/[^\d+]/g, '')}`;
export const complaintGreeting = (contact: string | null, staff: string, tokenNo: string) =>
  `Dear ${contact?.trim() || 'Partner'}, this is ${staff} from INDFURN regarding your complaint, ${ticketLabel(tokenNo)}.`;

/** "Just now", "5m ago", "3h ago", "2d ago", then the date. */
export function complaintAgo(iso: string, now = new Date()): string {
  const minutes = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ago`;
  if (minutes < 7 * 24 * 60) return `${Math.floor(minutes / (24 * 60))}d ago`;
  return complaintDate(iso, now);
}

export type DealerComplaint = {
  id: string;
  token_no: string;
  status: ComplaintStatus;
  decision: ComplaintDecision | null;
  description: string | null;
  voice_path: string | null;
  photos: string[];
  product_id: string | null;
  product_text: string | null;
  dealer_message: string | null;
  picked_up_at: string | null;
  collector_name: string | null;
  pickup_photo_path: string | null;
  created_at: string;
  updated_at: string;
  service_mode: ServiceMode | null;
  charge_mode: ChargeMode | null;
  driver_name: string | null;
  vehicle_no: string | null;
  assigned_at: string | null;
  received_at: string | null;
  credit_note_ref: string | null;
};
/** Columns the dealer pages select. No inspection column exists on this table; the pickup code is read through `dealerPickupTokens()`. */
export const DEALER_COMPLAINT_COLS =
  'id, token_no, status, decision, description, voice_path, photos, product_id, product_text, dealer_message, picked_up_at, collector_name, pickup_photo_path, created_at, updated_at, service_mode, charge_mode, driver_name, vehicle_no, assigned_at, received_at, credit_note_ref';

/** What a Team task is called on a ticket (staff screens only). */
export const TASK_LABEL: Record<string, string> = {
  PICKUP: 'Pick up',
  REPLACEMENT_DELIVERY: 'Deliver the replacement',
  SPARE_DELIVERY: 'Deliver the spare part',
  PART_ID: 'Identify the part',
  REPAIR: 'Repair & service',
  GUIDANCE: 'Technical guidance',
  COORDINATE: 'Coordination only',
  RECEIVE: 'Check in the return',
  TRIAGE: 'Confirm the return',
  ACCOUNTS: 'Credit note',
};

export type TaskLine = { duty: string; kind: string; role: 'OWNER' | 'VIEW'; status: 'OPEN' | 'DONE' | 'CANCELLED' };

/** The open jobs a ticket still waits on: Team tasks that own a result, not the ones that only watch. */
export const openOwnerTasks = (tasks: TaskLine[]) => tasks.filter((t) => t.role === 'OWNER' && t.status === 'OPEN');

export const dutyName = (duty: string) => PERMISSION_LABEL[duty as OpsDuty]?.label ?? duty;

/** "Now with": who the ticket is waiting on. Pure, so a dealer screen can reuse the parts that name no one. Null once it is over. */
export function nowWith(c: { status: ComplaintStatus; inspectorName?: string | null; tasks: TaskLine[] }): string | null {
  switch (c.status) {
    case 'REGISTERED':
      return 'Awaiting salesperson';
    case 'AWAITING_INSPECTION':
      return c.inspectorName ? `Assessment: ${c.inspectorName}` : 'Assessment in progress';
    case 'INSPECTED':
      return 'Management approval';
    case 'APPROVED':
    case 'PICKED_UP': {
      const duties = [...new Set(openOwnerTasks(c.tasks).map((t) => dutyName(t.duty)))];
      return duties.length ? duties.join(', ') : null;
    }
    default:
      return null;
  }
}

/**
 * The dealer's "what is happening / what happens next" pair. Fixed sentences only: no staff names, internal notes, amounts or
 * service location. `hasPickupCode` is whether this dealer's pickup QR is waiting.
 */
export function dealerStageText(c: { status: ComplaintStatus; decision: ComplaintDecision | null; service_mode: ServiceMode | null; charge_mode: ChargeMode | null; dealer_message: string | null; received_at: string | null; credit_note_ref: string | null }, hasPickupCode: boolean): { now: string; next: string | null } {
  switch (c.status) {
    case 'REGISTERED':
      return { now: 'Your complaint has been received.', next: 'Our team will contact you to assess it.' };
    case 'AWAITING_INSPECTION':
      return { now: 'Our team is assessing the item.', next: 'The resolution will be confirmed after assessment.' };
    case 'INSPECTED':
      return { now: 'Assessment complete. The resolution is under review.', next: 'The decision will appear here.' };
    case 'APPROVED': {
      const label = c.decision ? DECISION_LABEL[c.decision] : 'your request';
      const terms = decisionTerms(c.service_mode, c.charge_mode);
      return { now: `Approved for ${label}${terms ? ` (${terms})` : ''}.`, next: needsPickup(c.decision) && hasPickupCode ? 'Show the pickup QR below when our team arrives.' : 'Our team will coordinate with you.' };
    }
    case 'PICKED_UP':
      return { now: c.received_at ? 'Collected by our team. Received at warehouse.' : 'Collected by our team.', next: 'The complaint will be closed once resolved.' };
    case 'REJECTED':
      return { now: c.dealer_message ? `Not approved. ${c.dealer_message}` : 'Not approved.', next: null };
    case 'CLOSED':
      return { now: c.credit_note_ref ? `Resolved and closed. Credit note no. ${c.credit_note_ref}.` : 'Resolved and closed.', next: null };
  }
}
