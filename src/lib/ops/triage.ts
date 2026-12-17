// What can happen to a returned item (047). Client-safe wording and shapes. Staff only: none of it belongs on a dealer screen.
export const TRIAGE_BUCKETS = ['DIRECT_TO_STOCK', 'REPAIR_TO_STOCK', 'REPAIR_TO_PROMO', 'SCRAP'] as const;
export type TriageBucket = (typeof TRIAGE_BUCKETS)[number];

export const BUCKET_LABEL: Record<TriageBucket, { label: string; description: string }> = {
  DIRECT_TO_STOCK: { label: 'Back to stock', description: 'Good as it is.' },
  REPAIR_TO_STOCK: { label: 'Repair, then stock', description: 'Sells as normal stock once it is fixed.' },
  REPAIR_TO_PROMO: { label: 'Repair, then promotion', description: 'Sells as a promotion piece once it is fixed.' },
  SCRAP: { label: 'Scrap', description: 'Cannot be sold.' },
};

/** A return that was picked up and is not confirmed yet. */
export type PendingReturn = {
  complaint_id: string;
  due_at: string | null;
  token_no: string;
  decision: string | null;
  picked_up_at: string | null;
  collector_name: string | null;
  item: string | null;
  sku: string | null;
  firm: string;
  recommended_bucket: TriageBucket | null;
  recommended_note: string | null;
  recommended_at: string | null;
  recommended_by_name: string | null;
};

/** A return the warehouse has confirmed. */
export type TriagedReturn = {
  complaint_id: string;
  recommended_bucket: TriageBucket | null;
  recommended_note: string | null;
  confirmed_bucket: TriageBucket;
  confirmed_note: string | null;
  confirmed_at: string;
  confirmed_by_name: string | null;
  token_no: string;
  item: string | null;
  firm: string;
};

export type Returns = { pending: PendingReturn[]; history: TriagedReturn[] };

export const isOverdue = (dueAt: string | null, now: number) => dueAt !== null && new Date(dueAt).getTime() < now;
