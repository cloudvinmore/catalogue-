import { MEDIA_ACCESS, canAccess, canApproveDealers, canManageStaffPhotos, canManageTeam, canWorkOrders, isDigitalMarketing, pendingTabs, type PermissionSet } from '@/lib/auth/permissions';
import { DEALER_ROLES, INTERNAL_ROLES, type UserRole } from '@/lib/types';

type Who = { role: UserRole; permissions: PermissionSet; dealerSelfApproval?: boolean } | null | undefined;

/**
 * Capability map for nav and home tiles, driven by the person's effective permissions (owner-only pages stay owner-only).
 * UI hints only: the database (RLS, views, triggers) and requireRole / requirePermission are the real gates.
 * Products (with bulk import) follows manage_products, which the owner always holds and a catalogue editor can be given (it
 * needs dealer price, so never Digital Marketing); the product list, banners and QR stickers also open with media rights.
 * Everything else under /admin is the owner's.
 */
export const CAPABILITIES = {
  manageProducts: (p: Who) => canAccess(p, 'manage_products'),
  /** The product list, photo / description editor and Home banners (manage_products includes it). */
  manageMedia: (p: Who) => canAccess(p, MEDIA_ACCESS),
  manageEmployees: (p: Who) => p?.role === 'super_admin',
  manageSettings: (p: Who) => p?.role === 'super_admin',
  qrStudio: (p: Who) => canAccess(p, MEDIA_ACCESS),
  leads: (p: Who) => p?.role === 'super_admin',
  scoreboard: (p: Who) => p?.role === 'super_admin',
  team: (p: Who) => canManageTeam(p),
  /** /admin/dealers: approve, suspend and reset dealer accounts. */
  dealers: (p: Who) => canApproveDealers(p),
  /** Staff ID photos & the studio: Graphics & Digital Marketing and the owner. */
  staffPhotos: (p: Who) => canManageStaffPhotos(p),
  /** Has at least one /pending queue. */
  pending: (p: Who) => pendingTabs(p).length > 0,
  catalogue: (p: Who) => canAccess(p, 'view_catalogue'),
  viewPrices: (p: Who) => canAccess(p, 'view_mrp'),
  customers: (p: Who) => canAccess(p, 'manage_customers'),
  orders: (p: Who) => canWorkOrders(p),
  scan: (p: Who) => canAccess(p, 'view_catalogue'),
  /** Dealer complaints: the firm's salesperson works them, approvers decide (the database narrows the list). */
  complaints: (p: Who) => canAccess(p, 'manage_customers'),
  /** Return pickup: any active internal login, even one with every switch off. Never Digital Marketing. */
  pickup: (p: Who) => isInternalRole(p?.role) && !isDigitalMarketing(p),
  /** Showroom tools that face a customer: kiosk, shortlist, lookbook, Present mode. Never Digital Marketing. */
  showroom: (p: Who) => canAccess(p, 'view_catalogue') && !isDigitalMarketing(p),
} as const satisfies Record<string, (p: Who) => boolean>;

export type Capability = keyof typeof CAPABILITIES;

export function can(profile: Who, capability: Capability): boolean {
  return CAPABILITIES[capability](profile);
}

export function isDealerRole(role: UserRole | string | null | undefined): boolean {
  return (DEALER_ROLES as readonly string[]).includes(role ?? '');
}

export function isInternalRole(role: UserRole | string | null | undefined): boolean {
  return (INTERNAL_ROLES as readonly string[]).includes(role ?? '');
}
