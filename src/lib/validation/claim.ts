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

/** One optional short clip per claim (migration 009: private bucket, 15 MB, same own-folder rules as the photos). */
export const CLAIM_VIDEO_BUCKET = 'claim-videos';
export const MAX_CLAIM_VIDEO_BYTES = 15 * 1024 * 1024;
/** MIME type -> file extension. iPhones record .mov (video/quicktime), Android phones .mp4. */
export const CLAIM_VIDEO_TYPES = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' } as const;
export type ClaimVideoType = keyof typeof CLAIM_VIDEO_TYPES;
export const CLAIM_VIDEO_ACCEPT = Object.keys(CLAIM_VIDEO_TYPES).join(',');

const uidPart = (userId: string) => userId.replace(/[^0-9a-f-]/gi, '');

export const claimPathFor = (userId: string) => new RegExp(`^claims/${uidPart(userId)}/[0-9a-f-]{36}\\.webp$`, 'i');
export const claimVideoPathFor = (userId: string) => new RegExp(`^claims/${uidPart(userId)}/[0-9a-f-]{36}\\.(mp4|webm|mov)$`);

const mb = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1);

/** Checked in the browser before uploading, and again on the server against what Storage actually stored. */
export function checkClaimVideo(file: { type: string; size: number }): { ok: true; ext: string; type: ClaimVideoType } | { ok: false; error: string } {
  const type = (file.type || '').toLowerCase() as ClaimVideoType;
  if (!(type in CLAIM_VIDEO_TYPES)) return { ok: false, error: 'Use an MP4, WebM or iPhone (MOV) video.' };
  if (!(file.size > 0)) return { ok: false, error: 'That video file is empty.' };
  if (file.size > MAX_CLAIM_VIDEO_BYTES) return { ok: false, error: `That video is ${mb(file.size)} MB. Keep it under 15 MB: about 10 to 20 seconds.` };
  return { ok: true, ext: CLAIM_VIDEO_TYPES[type], type };
}

export type ClaimableOrderItem = {
  order_item_id: string;
  product_id: string | null;
  variant_id: string | null;
  product_name: string;
  variant_sku: string;
  color_name: string | null;
  quantity: number;
  image_url: string | null;
};

export type ClaimableOrder = {
  order_id: string;
  doc_number: string;
  delivered_at: string;
  customer_id: string;
  customer_name: string;
  business_name: string | null;
  items: ClaimableOrderItem[];
};

const blankToUndefined = (v: unknown) => (typeof v === 'string' && !v.trim() ? undefined : v);
const optionalText = (max: number) => z.preprocess(blankToUndefined, z.string().trim().max(max).optional());
const optionalDay = z.preprocess(blankToUndefined, z.iso.date().optional());

/**
 * Body of POST /api/claims/eligible-orders. A POST on purpose: search text and mobile numbers never appear in a URL.
 * A mobile that is not a 10-digit Indian number is dropped, never an error.
 */
export const claimSearchSchema = z.object({
  orderId: z.preprocess(blankToUndefined, z.string().uuid().optional()),
  customerId: z.preprocess(blankToUndefined, z.string().uuid().optional()),
  q: optionalText(60),
  sku: z.preprocess(blankToUndefined, z.string().trim().toUpperCase().max(50).optional()),
  mobile: z
    .string()
    .max(20)
    .optional()
    .transform((v) => {
      const digits = (v ?? '').replace(/\s+/g, '').replace(/^\+91/, '');
      return /^[6-9]\d{9}$/.test(digits) ? digits : undefined;
    }),
  from: optionalDay,
  to: optionalDay,
  cursor: z.object({ at: z.iso.datetime({ offset: true }), id: z.string().uuid() }).optional(),
});
export type ClaimSearchInput = z.input<typeof claimSearchSchema>;
export type ClaimSearch = z.output<typeof claimSearchSchema>;
export type ClaimCursor = { at: string; id: string };
export type ClaimSearchResult = { orders: ClaimableOrder[]; nextCursor: ClaimCursor | null };
/** Orders per page; the server asks the database for one more to know whether there are others. */
export const CLAIM_PAGE = 15;

export const newClaimSchema = z.object({
  order_id: z.string({ error: 'Select a delivered order' }).uuid('Select a delivered order'),
  order_item_id: z.string({ error: 'Select the delivered item from that order' }).uuid('Select the delivered item from that order'),
  quantity: z.coerce.number().int().min(1, 'Quantity must be at least 1').max(9999),
  /** Optional customer confirmation; validated on the server against the delivered order. */
  customer_id: z.string().uuid().optional(),
  /** Colour SKU snapshot; validated on the server against the selected delivered order item. */
  sku: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9._-]{1,49}$/, 'Invalid item SKU')
    .optional(),
  claim_type: z.enum(CLAIM_TYPES, { error: 'Choose what happened' }),
  notes: z.string().trim().max(1000, 'At most 1000 characters').default(''),
  photos: z.array(z.string()).min(1, 'Add at least one photo').max(MAX_CLAIM_PHOTOS, `At most ${MAX_CLAIM_PHOTOS} photos`),
  /** Optional clip already uploaded to claim-videos/claims/<own uid>/; the server checks the path and the stored file. */
  video_path: z.string().max(120).optional(),
});
export type NewClaimInput = z.input<typeof newClaimSchema>;

export const claimReviewSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(CLAIM_STATUSES),
  resolution_note: z.string().trim().max(1000).default(''),
});

/** Short, readable claim reference for staff and the customer ("CLM-3F9A21C0"): the start of the claim's id. */
export const claimRef = (id: string) => `CLM-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
