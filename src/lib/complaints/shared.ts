// Dealer complaints (033): wording and shapes shared by the dealer app, the staff screens and the pickup page.
export const COMPLAINT_STATUSES = ['REGISTERED', 'AWAITING_INSPECTION', 'INSPECTED', 'APPROVED', 'REJECTED', 'PICKED_UP', 'CLOSED'] as const;
export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number];
export const COMPLAINT_DECISIONS = ['RETURN', 'REPLACEMENT', 'SERVICE', 'CREDIT_NOTE'] as const;
export type ComplaintDecision = (typeof COMPLAINT_DECISIONS)[number];
export const RECOMMENDATIONS = [...COMPLAINT_DECISIONS, 'REJECT'] as const;
export type Recommendation = (typeof RECOMMENDATIONS)[number];

export const MAX_COMPLAINT_PHOTOS = 3;
export const COMPLAINT_BUCKET = 'complaint-media';

/** What the dealer reads on the timeline. */
export const DEALER_STATUS_TEXT: Record<ComplaintStatus, string> = {
  REGISTERED: 'Registered',
  AWAITING_INSPECTION: 'Awaiting inspection',
  INSPECTED: 'Inspected · Awaiting office decision',
  APPROVED: 'Approved',
  REJECTED: 'Not approved',
  PICKED_UP: 'Picked up',
  CLOSED: 'Closed',
};
/** Staff wording. */
export const STAFF_STATUS_TEXT: Record<ComplaintStatus, string> = {
  ...DEALER_STATUS_TEXT,
  INSPECTED: 'Inspected · needs decision',
};
export const DECISION_LABEL: Record<ComplaintDecision, string> = {
  RETURN: 'Return',
  REPLACEMENT: 'Replacement',
  SERVICE: 'Service visit',
  CREDIT_NOTE: 'Credit note',
};
export const RECOMMENDATION_LABEL: Record<Recommendation, string> = { ...DECISION_LABEL, REJECT: 'Reject' };
/** These approvals need something collected, so they get a pickup QR. */
export const needsPickup = (decision: string | null) => decision === 'RETURN' || decision === 'REPLACEMENT' || decision === 'SERVICE';

/** Steps drawn on the dealer's timeline, for the path this complaint is on. */
export function timelineSteps(status: ComplaintStatus, decision: ComplaintDecision | null): { key: ComplaintStatus; label: string }[] {
  const steps: { key: ComplaintStatus; label: string }[] = [
    { key: 'REGISTERED', label: DEALER_STATUS_TEXT.REGISTERED },
    { key: 'AWAITING_INSPECTION', label: DEALER_STATUS_TEXT.AWAITING_INSPECTION },
    { key: 'INSPECTED', label: DEALER_STATUS_TEXT.INSPECTED },
    status === 'REJECTED' ? { key: 'REJECTED', label: DEALER_STATUS_TEXT.REJECTED } : { key: 'APPROVED', label: decision ? `Approved · ${DECISION_LABEL[decision]}` : 'Approved' },
  ];
  if (needsPickup(decision)) steps.push({ key: 'PICKED_UP', label: DEALER_STATUS_TEXT.PICKED_UP });
  steps.push({ key: 'CLOSED', label: DEALER_STATUS_TEXT.CLOSED });
  return steps;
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
  pickup_token: string | null;
  picked_up_at: string | null;
  collector_name: string | null;
  pickup_photo_path: string | null;
  created_at: string;
  updated_at: string;
};
/** Columns the dealer pages select. No inspection column exists on this table. */
export const DEALER_COMPLAINT_COLS =
  'id, token_no, status, decision, description, voice_path, photos, product_id, product_text, dealer_message, pickup_token, picked_up_at, collector_name, pickup_photo_path, created_at, updated_at';
