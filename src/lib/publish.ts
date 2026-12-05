// Product publish states (public.products.publish_status, migration 018). Client-safe.
// Only PUBLISHED and active products reach the catalogue; the others wait on the Pending page.

export const PUBLISH_STATUSES = ['PUBLISHED', 'PENDING_MEDIA', 'PENDING_PRICING', 'CHANGES_REQUESTED'] as const;
export type PublishStatus = (typeof PUBLISH_STATUSES)[number];

export const PUBLISH_LABEL: Record<PublishStatus, string> = {
  PUBLISHED: 'Live',
  PENDING_MEDIA: 'Needs photos',
  PENDING_PRICING: 'Needs pricing',
  CHANGES_REQUESTED: 'Sent back',
};

export const PUBLISH_DOT: Record<PublishStatus, string> = {
  PUBLISHED: 'bg-ok',
  PENDING_MEDIA: 'bg-gold',
  PENDING_PRICING: 'bg-gold',
  CHANGES_REQUESTED: 'bg-danger',
};
