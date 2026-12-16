import type { UserRole } from '@/lib/types';

/**
 * The three sign-in doors, enforced on the server (sign-in action, pre-login lookup, passkey routes), never by the page alone.
 *   staff (`/login`):        managers and every operational role, INDFURN Team included. Never links to the owner door.
 *                            `/ops/login` is the same door and form under the Team app's name and icon (045).
 *   owner (`/owner/login`):  super_admin only. Unlisted: nothing in the app links to it, and signed-out redirects never name it.
 *   dealer (`/dealer/login`): dealer roles only (Phase 2). Password only, always device-locked.
 * A person at the wrong door gets exactly the same answer as an unknown or inactive ID, so staff cannot probe owner IDs.
 */
export type Portal = 'staff' | 'owner' | 'dealer';

const PORTAL_ROLES: Record<Portal, readonly UserRole[]> = {
  staff: ['manager', 'sales_staff', 'marketing_staff', 'ops_staff'],
  owner: ['super_admin'],
  dealer: ['dealer_owner', 'dealer_staff'],
};

export const OWNER_LOGIN_PATH = '/owner/login';
export const STAFF_LOGIN_PATH = '/login';
export const DEALER_LOGIN_PATH = '/dealer/login';
export const OWNER_MANIFEST_PATH = '/owner/manifest.webmanifest';
export const OPS_LOGIN_PATH = '/ops/login';
export const OPS_MANIFEST_PATH = '/ops/manifest.webmanifest';

/** The staff-portal door a signed-in role is sent back to on sign-out, lock or a refused device. Not for the owner. */
export function staffDoorFor(role: string | null | undefined): string {
  return role === 'ops_staff' ? OPS_LOGIN_PATH : STAFF_LOGIN_PATH;
}

/**
 * Where a shared showroom tablet goes instead of the owner door: the staff door, keeping only the "why you are here" note.
 * `next` is dropped: it came from an owner screen.
 */
export function staffDoorInstead(param: (name: 'locked' | 'expired' | 'device') => string | null | undefined): string {
  const kept = new URLSearchParams();
  for (const name of ['locked', 'expired', 'device'] as const) {
    const value = param(name);
    if (value) kept.set(name, value);
  }
  return kept.size ? `${STAFF_LOGIN_PATH}?${kept}` : STAFF_LOGIN_PATH;
}

export function roleAllowedInPortal(portal: Portal, role: string | null | undefined): boolean {
  return (PORTAL_ROLES[portal] as readonly string[]).includes(role ?? '');
}

export function portalPath(portal: Portal): string {
  return portal === 'owner' ? OWNER_LOGIN_PATH : portal === 'dealer' ? DEALER_LOGIN_PATH : STAFF_LOGIN_PATH;
}

/**
 * The door named by a STAFF sign-in form or passkey request. Anything but the exact string 'owner' is the staff door (fails
 * toward the narrower set of roles per door). The dealer door is never chosen by client input: it has its own actions.
 */
export function parsePortal(value: unknown): 'staff' | 'owner' {
  return value === 'owner' ? 'owner' : 'staff';
}
