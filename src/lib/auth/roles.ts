import { MEDIA_ACCESS, canAccess, canManageStaffPhotos, canManageTeam, canWorkOrders, pendingTabs, type PermissionSet } from '@/lib/auth/permissions';
import { INTERNAL_ROLES, type UserRole } from '@/lib/types';

type Who = { role: UserRole; permissions: PermissionSet } | null | undefined;

/**
 * Capability map for nav and home tiles, driven by the person's effective permissions (owner-only pages stay owner-only).
 * UI hints only: the database (RLS, views, triggers) and requireRole / requirePermission are the real gates.
 * Products (with bulk import and Home banners) and QR stickers follow manage_products, which the owner always holds and a
 * catalogue editor can be given (it needs dealer price, so never warehouse / production). Everything else under /admin is the owner's.
 */
export const CAPABILITIES = {
  manageProducts: (p: Who) => canAccess(p, 'manage_products'),
  /** The product list, photo / description editor and Home banners (manage_products includes it). */
  manageMedia: (p: Who) => canAccess(p, MEDIA_ACCESS),
  manageEmployees: (p: Who) => p?.role === 'super_admin',
  manageSettings: (p: Who) => p?.role === 'super_admin',
  qrStudio: (p: Who) => canAccess(p, 'manage_products'),
  resolveClaims: (p: Who) => p?.role === 'super_admin',
  leads: (p: Who) => p?.role === 'super_admin',
  scoreboard: (p: Who) => p?.role === 'super_admin',
  team: (p: Who) => canManageTeam(p),
  /** Staff ID photos & the studio: Graphics & Digital Marketing and the owner. */
  staffPhotos: (p: Who) => canManageStaffPhotos(p),
  /** Has at least one /pending queue. */
  pending: (p: Who) => pendingTabs(p).length > 0,
  catalogue: (p: Who) => canAccess(p, 'view_catalogue'),
  viewPrices: (p: Who) => canAccess(p, 'view_mrp'),
  customers: (p: Who) => canAccess(p, 'manage_customers'),
  orders: (p: Who) => canWorkOrders(p),
  verifyPayments: (p: Who) => canAccess(p, 'verify_payments'),
  despatch: (p: Who) => canAccess(p, 'manage_despatch'),
  gate: (p: Who) => canAccess(p, 'gate_security'),
  scan: (p: Who) => canAccess(p, 'view_catalogue'),
  claims: (p: Who) => canAccess(p, 'log_claims'),
} as const satisfies Record<string, (p: Who) => boolean>;

export type Capability = keyof typeof CAPABILITIES;

export function can(profile: Who, capability: Capability): boolean {
  return CAPABILITIES[capability](profile);
}

export function isInternalRole(role: UserRole | string | null | undefined): boolean {
  return (INTERNAL_ROLES as readonly string[]).includes(role ?? '');
}
