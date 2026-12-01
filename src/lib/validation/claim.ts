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

export const newClaimSchema = z.object({
  /** Product or colour SKU: typed, scanned, or filled in by the name and colour picker (a colour SKU). */
  sku: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9._-]{1,49}$/, 'Find the product by name, scan it, or type its SKU'),
  claim_type: z.enum(CLAIM_TYPES, { error: 'Choose what happened' }),
  notes: z.string().trim().max(1000, 'At most 1000 characters').default(''),
  photos: z.array(z.string()).min(1, 'Add at least one photo').max(MAX_CLAIM_PHOTOS, `At most ${MAX_CLAIM_PHOTOS} photos`),
  /** Optional clip already uploaded to claim-videos/claims/<own uid>/; the server checks the path and the stored file. */
  video_path: z.string().max(120).optional(),
  /** Optional dealer/customer link. Honoured for sales and admin only; the server ignores it for warehouse. */
  customer_id: z.string().uuid().optional(),
});
export type NewClaimInput = z.input<typeof newClaimSchema>;

export const claimReviewSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(CLAIM_STATUSES),
  resolution_note: z.string().trim().max(1000).default(''),
});
