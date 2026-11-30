import { z } from 'zod';

export const CLAIM_TYPES = ['MANUFACTURING_DEFECT', 'TRANSIT_DAMAGE', 'MISSING_PART', 'CUSTOMER_RETURN'] as const;
export type ClaimType = (typeof CLAIM_TYPES)[number];
export const CLAIM_STATUSES = ['OPEN', 'UNDER_REVIEW', 'RESOLVED', 'REJECTED'] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export const CLAIM_TYPE_LABEL: Record<ClaimType, { label: string; hint: string }> = {
  MANUFACTURING_DEFECT: { label: 'Manufacturing defect', hint: 'Faulty finish, joint, fabric or mechanism' },
  TRANSIT_DAMAGE: { label: 'Transit damage', hint: 'Broken or scratched while moving or loading' },
  MISSING_PART: { label: 'Missing part', hint: 'Screws, legs, cushions or a box of the set' },
  CUSTOMER_RETURN: { label: 'Customer return', hint: 'Returned by a dealer or customer' },
};

export const CLAIM_STATUS_LABEL: Record<ClaimStatus, string> = {
  OPEN: 'Open',
  UNDER_REVIEW: 'Under review',
  RESOLVED: 'Resolved',
  REJECTED: 'Rejected',
};

/** Allowed admin moves. OPEN → UNDER_REVIEW → RESOLVED / REJECTED, with reopen and quick reject. */
export const CLAIM_TRANSITIONS: Record<ClaimStatus, ClaimStatus[]> = {
  OPEN: ['UNDER_REVIEW', 'REJECTED'],
  UNDER_REVIEW: ['RESOLVED', 'REJECTED', 'OPEN'],
  RESOLVED: ['UNDER_REVIEW'],
  REJECTED: ['UNDER_REVIEW'],
};

export const CLAIM_BUCKET = 'claim-photos';
export const MAX_CLAIM_PHOTOS = 4;

export const claimPathFor = (userId: string) =>
  new RegExp(`^claims/${userId.replace(/[^0-9a-f-]/gi, '')}/[0-9a-f-]{36}\\.webp$`, 'i');

export const newClaimSchema = z.object({
  sku: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9._-]{1,49}$/, 'Scan or type the product or colour SKU'),
  claim_type: z.enum(CLAIM_TYPES, { error: 'Choose what happened' }),
  notes: z.string().trim().max(1000, 'At most 1000 characters').default(''),
  photos: z.array(z.string()).min(1, 'Add at least one photo').max(MAX_CLAIM_PHOTOS, `At most ${MAX_CLAIM_PHOTOS} photos`),
  /** Optional dealer/customer link. Honoured for sales and admin only; the server ignores it for warehouse. */
  customer_id: z.string().uuid().optional(),
});
export type NewClaimInput = z.input<typeof newClaimSchema>;

export const claimReviewSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(CLAIM_STATUSES),
  resolution_note: z.string().trim().max(1000).default(''),
});
