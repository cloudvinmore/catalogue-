// Product publish states (public.products.publish_status, migrations 018 and 039). Client-safe.
// Only PUBLISHED and active products reach the catalogue; the others wait on the Pending page (REJECTED ones stay off it).

export const PUBLISH_STATUSES = ['PUBLISHED', 'PENDING_MEDIA', 'PENDING_PRICING', 'CHANGES_REQUESTED', 'PENDING_APPROVAL', 'REJECTED'] as const;
export type PublishStatus = (typeof PUBLISH_STATUSES)[number];

export const PUBLISH_LABEL: Record<PublishStatus, string> = {
  PUBLISHED: 'Published',
  PENDING_MEDIA: 'Needs photos',
  PENDING_PRICING: 'Needs pricing',
  CHANGES_REQUESTED: 'Changes requested',
  PENDING_APPROVAL: 'Awaiting approval',
  REJECTED: 'Rejected',
};

export const PUBLISH_DOT: Record<PublishStatus, string> = {
  PUBLISHED: 'bg-ok',
  PENDING_MEDIA: 'bg-gold',
  PENDING_PRICING: 'bg-gold',
  CHANGES_REQUESTED: 'bg-danger',
  PENDING_APPROVAL: 'bg-gold',
  REJECTED: 'bg-danger',
};
