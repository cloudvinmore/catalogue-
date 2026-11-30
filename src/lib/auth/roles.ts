import type { UserRole } from '@/lib/types';

/** Capability map mirroring PRD §4. UI hints only — the database (RLS/views) is the real gate. */
export const CAPABILITIES = {
  manageProducts: ['super_admin'],
  manageEmployees: ['super_admin'],
  manageSettings: ['super_admin'],
  qrStudio: ['super_admin'],
  viewPrices: ['super_admin', 'sales_staff'],
  customers: ['super_admin', 'sales_staff'],
  orders: ['super_admin', 'sales_staff'],
  scan: ['super_admin', 'sales_staff', 'warehouse_staff'],
  claims: ['super_admin', 'sales_staff', 'warehouse_staff'],
  resolveClaims: ['super_admin'],
  leads: ['super_admin'],
} as const satisfies Record<string, readonly UserRole[]>;

export type Capability = keyof typeof CAPABILITIES;

export function can(role: UserRole | null | undefined, capability: Capability): boolean {
  return !!role && (CAPABILITIES[capability] as readonly UserRole[]).includes(role);
}

export function isInternalRole(role: UserRole | null | undefined): boolean {
  return role === 'super_admin' || role === 'sales_staff' || role === 'warehouse_staff';
}
