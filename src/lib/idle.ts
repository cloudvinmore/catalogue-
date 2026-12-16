// Idle-lock rules (pure: the component, the server action and `local:smoke` share them).
import { staffDoorFor } from './auth/portal';
import { safeNextPath } from './utils';

/** Locked after 30 minutes without use. */
export const IDLE_MS = 30 * 60 * 1000;
/** The warning shows this long before the lock. */
export const IDLE_WARN_MS = 60 * 1000;

/** sessionStorage key of this person's last use of the app in this tab (the sign-in doors clear every such key). */
export const activityKey = (userId: string) => `indfurn_last_active:${userId}`;

/** Back-office work pauses the lock (activity is still recorded there). */
export const isIdleExempt = (pathname: string) => pathname === '/admin' || pathname.startsWith('/admin/');

/**
 * Where a locked screen goes. The owner goes to the owner door, with no `next` (the standalone owner app has no address bar and
 * /login refuses owners); only the owner's own session ever produces that address. Never on a shared showroom tablet.
 * Everyone else returns to where they were.
 */
export type LockReason = 'manual' | 'idle';

/** `?locked=` value -> reason. `1` (older links) reads as idle. */
export function parseLockReason(raw: string | string[] | undefined): LockReason | null {
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (v === 'manual') return 'manual';
  if (v === 'idle' || v === '1') return 'idle';
  return null;
}

/** Why a sign-in door was opened: a lock, or a session that ended mid-task (`?expired=1`, sent after a 401). */
export type ExitReason = LockReason | 'expired';

export function parseExitReason(locked: string | string[] | undefined, expired: string | string[] | undefined): ExitReason | null {
  const e = Array.isArray(expired) ? expired[0] : expired;
  return parseLockReason(locked) ?? (e === '1' ? 'expired' : null);
}

export const LOCK_MESSAGE: Record<ExitReason, string> = {
  manual: 'Session locked. Sign in to continue.',
  idle: 'Locked after 30 minutes without use. Sign in to continue.',
  expired: 'Your session ended. Sign in to continue.',
};

/** Shown under the lock message when a form draft was kept on this device (src/lib/form-draft.ts). */
export const DRAFT_KEPT_MESSAGE = 'Your unsaved form inputs were saved on this device. Sign back in with your account to continue.';

export function lockTarget(role: string | null | undefined, path: string, reason: LockReason = 'idle', sharedTablet = false): string {
  const why: LockReason = reason === 'manual' ? 'manual' : 'idle';
  // An owner left signed in on a shared showroom tablet goes to the staff door, without the owner screen they were on.
  if (role === 'super_admin') return sharedTablet ? `/login?locked=${why}` : `/owner/login?locked=${why}`;
  const door = staffDoorFor(role);
  const next = safeNextPath(path, '/');
  return next === '/' ? `${door}?locked=${why}` : `${door}?locked=${why}&next=${encodeURIComponent(next)}`;
}
