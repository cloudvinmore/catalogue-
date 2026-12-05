import type { UserRole } from '@/lib/types';

/**
 * The two sign-in doors, enforced on the server (sign-in action, pre-login lookup, passkey routes), never by the page alone.
 *   staff (`/login`):        managers and every operational role. Never links to the owner door.
 *   owner (`/owner/login`):  super_admin only. Unlisted: nothing in the app links to it, and signed-out redirects never name it.
 * A person at the wrong door gets exactly the same answer as an unknown or inactive ID, so staff cannot probe owner IDs.
 */
export type Portal = 'staff' | 'owner';

const PORTAL_ROLES: Record<Portal, readonly UserRole[]> = {
  staff: ['manager', 'sales_staff', 'warehouse_staff', 'accounts_staff', 'production_staff', 'marketing_staff', 'security_staff'],
  owner: ['super_admin'],
};

export const OWNER_LOGIN_PATH = '/owner/login';
export const STAFF_LOGIN_PATH = '/login';

export function roleAllowedInPortal(portal: Portal, role: string | null | undefined): boolean {
  return (PORTAL_ROLES[portal] as readonly string[]).includes(role ?? '');
}

export function portalPath(portal: Portal): string {
  return portal === 'owner' ? OWNER_LOGIN_PATH : STAFF_LOGIN_PATH;
}

/** Anything but the exact string 'owner' is the staff door (fails toward the narrower set of roles per door). */
export function parsePortal(value: unknown): Portal {
  return value === 'owner' ? 'owner' : 'staff';
}
