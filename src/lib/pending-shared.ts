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
  /** Dealer complaints waiting on this approver: to check or decide. */
  complaints: number;
  /** Someone is waiting for this person's answer (dealers, products, staff, complaints): the red number. */
  decisions: number;
  /** Photos, logos and details still to add: a calm grey number, never part of the badge for an approver. */
  tidy: number;
  /** The badge: `decisions`, plus the photo and logo work of the media team. */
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
  decisions: 0,
  tidy: 0,
  total: 0,
};

/** The parts the badge counts, and only those: its sentence then adds up to its number. `media` = photos and logos are this person's work. */
export const countedSummary = (c: PendingCounts, media: boolean): string[] =>
  pendingSummary({ ...c, productsNeedDetails: 0, teamStaffNeedPhoto: 0, waitingOnGraphics: 0, mySubmissions: 0, ...(media ? {} : { productsNeedMedia: 0, staffNeedPhoto: 0, dealerLogos: 0 }) });

/** "2 products need photos", "1 staff ID photo request pending": only what is waiting, decisions first. */
export function pendingSummary(c: PendingCounts): string[] {
  const parts: string[] = [];
  if (c.dealerApprovals) parts.push(c.dealerApprovals === 1 ? '1 dealer to approve' : `${c.dealerApprovals} dealers to approve`);
  if (c.dealerStaff) parts.push(c.dealerStaff === 1 ? '1 dealer team login to approve' : `${c.dealerStaff} dealer team logins to approve`);
  if (c.dealerSeats) parts.push(c.dealerSeats === 1 ? '1 dealer asks for more team logins' : `${c.dealerSeats} dealers ask for more team logins`);
  if (c.productApprovals) parts.push(c.productApprovals === 1 ? '1 product to approve' : `${c.productApprovals} products to approve`);
  if (c.productsNeedPricing) parts.push(c.productsNeedPricing === 1 ? '1 product needs a price' : `${c.productsNeedPricing} products need a price`);
  if (c.staffToVerify) parts.push(c.staffToVerify === 1 ? '1 new staff member to approve' : `${c.staffToVerify} new staff to approve`);
  if (c.complaints) parts.push(c.complaints === 1 ? '1 complaint to answer' : `${c.complaints} complaints to answer`);
  if (c.myChangesRequested) parts.push(c.myChangesRequested === 1 ? '1 product sent back to you' : `${c.myChangesRequested} products sent back to you`);
  if (c.staffNeedPhoto) parts.push(c.staffNeedPhoto === 1 ? '1 staff ID photo to add' : `${c.staffNeedPhoto} staff ID photos to add`);
  if (c.productsNeedMedia) parts.push(c.productsNeedMedia === 1 ? '1 product needs photos' : `${c.productsNeedMedia} products need photos`);
  if (c.productsNeedDetails) parts.push(c.productsNeedDetails === 1 ? '1 product to complete' : `${c.productsNeedDetails} products to complete`);
  if (c.teamStaffNeedPhoto && !c.staffNeedPhoto) {
    parts.push(c.teamStaffNeedPhoto === 1 ? '1 team ID photo to add' : `${c.teamStaffNeedPhoto} team ID photos to add`);
  }
  const waitingProducts = Math.max(0, c.waitingOnGraphics - c.teamStaffNeedPhoto);
  // The owner's photos list is the same products: said once.
  if (waitingProducts && !c.productsNeedMedia) parts.push(`${waitingProducts} products waiting on Graphics`);
  if (c.dealerLogos) parts.push(c.dealerLogos === 1 ? '1 dealer needs a logo' : `${c.dealerLogos} dealers need a logo`);
  const ownWaiting = c.mySubmissions - c.myChangesRequested;
  if (ownWaiting > 0) parts.push(`${ownWaiting} of your submissions waiting`);
  return parts;
}
