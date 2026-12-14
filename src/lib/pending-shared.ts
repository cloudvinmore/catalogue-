// The /pending numbers. Client-safe. The first four come from public.get_pending_verification_counts (migration 018).

export type PendingCounts = {
  productsNeedMedia: number;
  productsNeedPricing: number;
  staffNeedPhoto: number;
  staffToVerify: number;
  /** Live products missing a colour photo, MOQ, packing or availability. */
  productsNeedDetails: number;
  /** Active team members created without a photo by this manager, waiting on Graphics. */
  teamStaffNeedPhoto: number;
  /** Products and team ID photos a manager or the owner can follow while they wait for Graphics. */
  waitingOnGraphics: number;
  /** This person's own drafts and staff requests still waiting for someone else. */
  mySubmissions: number;
  /** Dealer registrations waiting to be approved or rejected. */
  dealerApprovals: number;
  /** Dealer firms asking for more team logins. */
  dealerSeats: number;
  /** Dealer team logins waiting for INDFURN to approve them. */
  dealerStaff: number;
  /** Trading dealer firms with no logo yet, for media people. */
  dealerLogos: number;
  /** Submitted products and price / detail change requests waiting for a Manager or the owner (039). */
  productApprovals: number;
  /** This person's products a Manager sent back to be fixed. */
  myChangesRequested: number;
  /** Dealer complaints waiting on this approver: to inspect, decide or close. */
  complaints: number;
  /** The badge: every waiting item on this person's Pending page, each counted once. */
  total: number;
};

export const NO_PENDING: PendingCounts = {
  productsNeedMedia: 0,
  productsNeedPricing: 0,
  staffNeedPhoto: 0,
  staffToVerify: 0,
  productsNeedDetails: 0,
  teamStaffNeedPhoto: 0,
  waitingOnGraphics: 0,
  mySubmissions: 0,
  dealerApprovals: 0,
  dealerSeats: 0,
  dealerStaff: 0,
  dealerLogos: 0,
  productApprovals: 0,
  myChangesRequested: 0,
  complaints: 0,
  total: 0,
};

/** "2 products need photos", "1 staff ID photo request pending": only what is waiting, in the order people act on it. */
export function pendingSummary(c: PendingCounts): string[] {
  const parts: string[] = [];
  if (c.productApprovals) parts.push(c.productApprovals === 1 ? '1 product approval request waiting' : `${c.productApprovals} product approval requests waiting`);
  if (c.myChangesRequested) parts.push(c.myChangesRequested === 1 ? '1 product sent back to you' : `${c.myChangesRequested} products sent back to you`);
  if (c.staffNeedPhoto) parts.push(c.staffNeedPhoto === 1 ? '1 staff ID photo request pending' : `${c.staffNeedPhoto} staff ID photo requests pending`);
  if (c.productsNeedMedia) parts.push(c.productsNeedMedia === 1 ? '1 product needs photos' : `${c.productsNeedMedia} products need photos`);
  if (c.productsNeedPricing) parts.push(c.productsNeedPricing === 1 ? '1 product needs a price' : `${c.productsNeedPricing} products need a price`);
  if (c.staffToVerify) parts.push(c.staffToVerify === 1 ? '1 new staff to verify' : `${c.staffToVerify} new staff to verify`);
  if (c.productsNeedDetails) parts.push(c.productsNeedDetails === 1 ? '1 product needs details' : `${c.productsNeedDetails} products need details`);
  if (c.teamStaffNeedPhoto && !c.staffNeedPhoto) {
    parts.push(c.teamStaffNeedPhoto === 1 ? '1 team ID photo request pending' : `${c.teamStaffNeedPhoto} team ID photo requests pending`);
  }
  const waitingProducts = Math.max(0, c.waitingOnGraphics - c.teamStaffNeedPhoto);
  // The owner's photos list is the same products: said once.
  if (waitingProducts && !c.productsNeedMedia) parts.push(`${waitingProducts} products waiting on Graphics`);
  if (c.dealerApprovals) parts.push(c.dealerApprovals === 1 ? '1 dealer to approve' : `${c.dealerApprovals} dealers to approve`);
  if (c.dealerStaff) parts.push(c.dealerStaff === 1 ? '1 dealer team login to approve' : `${c.dealerStaff} dealer team logins to approve`);
  if (c.dealerLogos) parts.push(c.dealerLogos === 1 ? '1 dealer needs a logo' : `${c.dealerLogos} dealers need a logo`);
  if (c.dealerSeats) parts.push(c.dealerSeats === 1 ? '1 dealer asks for more team logins' : `${c.dealerSeats} dealers ask for more team logins`);
  if (c.complaints) parts.push(c.complaints === 1 ? '1 dealer complaint waiting' : `${c.complaints} dealer complaints waiting`);
  const ownWaiting = c.mySubmissions - c.myChangesRequested;
  if (ownWaiting > 0) parts.push(`${ownWaiting} of your submissions waiting`);
  return parts;
}
