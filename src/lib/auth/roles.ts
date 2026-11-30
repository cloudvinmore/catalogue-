import { canAccess, canManageTeam, canWorkOrders, type PermissionSet } from '@/lib/auth/permissions';
import { INTERNAL_ROLES, type UserRole } from '@/lib/types';

type Who = { role: UserRole; permissions: PermissionSet } | null | undefined;

/**
 * Capability map for nav and home tiles, driven by the person's effective permissions (owner-only pages stay owner-only).
 * UI hints only: the database (RLS, views, triggers) and requireRole / requirePermission are the real gates.
 */
export const CAPABILITIES = {
  manageProducts: (p: Who) => p?.role === 'super_admin',
  manageEmployees: (p: Who) => p?.role === 'super_admin',
  manageSettings: (p: Who) => p?.role === 'super_admin',
  qrStudio: (p: Who) => p?.role === 'super_admin',
  resolveClaims: (p: Who) => p?.role === 'super_admin',
  leads: (p: Who) => p?.role === 'super_admin',
  team: (p: Who) => canManageTeam(p),
  catalogue: (p: Who) => canAccess(p, 'view_catalogue'),
  viewPrices: (p: Who) => canAccess(p, 'view_mrp'),
  customers: (p: Who) => canAccess(p, 'manage_customers'),
  orders: (p: Who) => canWorkOrders(p),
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
