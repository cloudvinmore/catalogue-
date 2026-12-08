// The /pending numbers. Client-safe. The first four come from public.get_pending_verification_counts (migration 018).

export type PendingCounts = {
  /** Discount requests this person can decide (025): always 0 unless they review discounts. A count, never an amount. */
  discountApprovals: number;
  /** Stock pings waiting for an answer (026): Warehouse and the owner only, 0 for everyone else. */
  stockPings: number;
  productsNeedMedia: number;
  productsNeedPricing: number;
  staffNeedPhoto: number;
  staffToVerify: number;
  /** Active team members created without a photo by this manager, waiting on Graphics. */
  teamStaffNeedPhoto: number;
  /** Products and team ID photos a manager or the owner can follow while they wait for Graphics. */
  waitingOnGraphics: number;
  /** This person's own drafts and staff requests still waiting for someone else. */
  mySubmissions: number;
  /** The badge: every waiting item on this person's Pending page, each counted once. */
  total: number;
};

export const NO_PENDING: PendingCounts = {
  discountApprovals: 0,
  stockPings: 0,
  productsNeedMedia: 0,
  productsNeedPricing: 0,
  staffNeedPhoto: 0,
  staffToVerify: 0,
  teamStaffNeedPhoto: 0,
  waitingOnGraphics: 0,
  mySubmissions: 0,
  total: 0,
};

/** "2 products need photos", "1 staff ID photo request pending": only what is waiting, in the order people act on it. */
export function pendingSummary(c: PendingCounts): string[] {
  const parts: string[] = [];
  if (c.stockPings) parts.push(c.stockPings === 1 ? '1 stock ping waiting for Warehouse' : `${c.stockPings} stock pings waiting for Warehouse`);
  if (c.discountApprovals) parts.push(c.discountApprovals === 1 ? '1 discount approval waiting' : `${c.discountApprovals} discount approvals waiting`);
  if (c.staffNeedPhoto)parts.push(c.staffNeedPhoto === 1 ? '1 staff ID photo request pending' : `${c.staffNeedPhoto} staff ID photo requests pending`);
  if (c.productsNeedMedia) parts.push(c.productsNeedMedia === 1 ? '1 product needs photos' : `${c.productsNeedMedia} products need photos`);
  if (c.productsNeedPricing) parts.push(c.productsNeedPricing === 1 ? '1 product needs a price' : `${c.productsNeedPricing} products need a price`);
  if (c.staffToVerify) parts.push(c.staffToVerify === 1 ? '1 new staff to verify' : `${c.staffToVerify} new staff to verify`);
  if (c.teamStaffNeedPhoto && !c.staffNeedPhoto) {
    parts.push(c.teamStaffNeedPhoto === 1 ? '1 team ID photo request pending' : `${c.teamStaffNeedPhoto} team ID photo requests pending`);
  }
  const waitingProducts = Math.max(0, c.waitingOnGraphics - c.teamStaffNeedPhoto);
  // The owner's photos list is the same products: said once.
  if (waitingProducts && !c.productsNeedMedia) parts.push(`${waitingProducts} products waiting on Graphics`);
  if (c.mySubmissions) parts.push(`${c.mySubmissions} of your submissions waiting`);
  return parts;
}
