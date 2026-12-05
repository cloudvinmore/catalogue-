// The /pending numbers. Client-safe. The first four come from public.get_pending_verification_counts (migration 018).

export type PendingCounts = {
  productsNeedMedia: number;
  productsNeedPricing: number;
  staffNeedPhoto: number;
  staffToVerify: number;
  /** Products a manager or the owner can follow while they wait for photos. */
  waitingOnGraphics: number;
  /** This person's own drafts and staff requests still waiting for someone else. */
  mySubmissions: number;
  /** The badge: every waiting item on this person's Pending page, each counted once. */
  total: number;
};

export const NO_PENDING: PendingCounts = { productsNeedMedia: 0, productsNeedPricing: 0, staffNeedPhoto: 0, staffToVerify: 0, waitingOnGraphics: 0, mySubmissions: 0, total: 0 };

/** "2 products need photos", "1 new staff to verify": only what is waiting, in the order people act on it. */
export function pendingSummary(c: PendingCounts): string[] {
  const parts: string[] = [];
  if (c.productsNeedMedia) parts.push(c.productsNeedMedia === 1 ? '1 product needs photos' : `${c.productsNeedMedia} products need photos`);
  if (c.productsNeedPricing) parts.push(c.productsNeedPricing === 1 ? '1 product needs a price' : `${c.productsNeedPricing} products need a price`);
  if (c.staffNeedPhoto) parts.push(c.staffNeedPhoto === 1 ? '1 staff member needs an ID photo' : `${c.staffNeedPhoto} staff need ID photos`);
  if (c.staffToVerify) parts.push(c.staffToVerify === 1 ? '1 new staff to verify' : `${c.staffToVerify} new staff to verify`);
  // The owner's photos list is the same products: said once.
  if (c.waitingOnGraphics && !c.productsNeedMedia) parts.push(`${c.waitingOnGraphics} waiting on Graphics`);
  if (c.mySubmissions) parts.push(`${c.mySubmissions} of your submissions waiting`);
  return parts;
}
