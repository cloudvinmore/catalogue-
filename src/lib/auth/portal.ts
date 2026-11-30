import type { UserRole } from '@/lib/types';

/**
 * The two sign-in doors. Staff (`/login`) is for floor roles; Owner / Admin / Manager (`/admin/login`) is for full control.
 * Enforced on the server (sign-in action, pre-login lookup, passkey sign-in), never by the page alone.
 */
export type Portal = 'staff' | 'admin';

const PORTAL_ROLES: Record<Portal, readonly UserRole[]> = {
  staff: ['sales_staff', 'warehouse_staff'],
  admin: ['super_admin'],
};

export function roleAllowedInPortal(portal: Portal, role: string): boolean {
  return (PORTAL_ROLES[portal] as readonly string[]).includes(role);
}

export function portalPath(portal: Portal): string {
  return portal === 'admin' ? '/admin/login' : '/login';
}

export function otherPortal(portal: Portal): Portal {
  return portal === 'admin' ? 'staff' : 'admin';
}

export function parsePortal(value: unknown): Portal {
  return value === 'admin' ? 'admin' : 'staff';
}
