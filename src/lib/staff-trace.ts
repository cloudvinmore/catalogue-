import 'server-only';
import { isInternalRole } from '@/lib/auth/roles';
import { staffProductRef, staffTraceCode } from '@/lib/dealer/trace-code';
import type { SessionProfile } from '@/lib/types';

/*
 * Anti-leak marks for internal staff (the staff counterpart of the dealer references). Every active internal login except the
 * owner carries a forensic watermark, a photo shield and, for catalogue products, a `Ref · XXXXXX-YYYY` reference. The codes are
 * HMACs under VISIT_COOKIE_SECRET (`lib/dealer/trace-code.ts`, messages `staff-trace:` / `staff-ref:`), so nothing is stored and a
 * code cannot be worked out or forged without the server. The HMAC never reaches a browser: screens receive only the finished
 * string. The owner is never marked: owner-only screens stay clean and the owner is who reads these codes.
 */

type Who = Pick<SessionProfile, 'role' | 'employee_code'>;

/** Who is marked at all (watermark and shield): an internal login that is not the owner. */
export function isStaffMarked(profile: Pick<SessionProfile, 'role'> | null | undefined): boolean {
  return !!profile && profile.role !== 'super_admin' && isInternalRole(profile.role);
}

/** The login part (6 characters) of a marked person's reference, or undefined for the owner or a login without a Staff ID. */
export function staffLoginRef(profile: Who | null | undefined): string | undefined {
  if (!profile || !isStaffMarked(profile) || !profile.employee_code) return undefined;
  return staffTraceCode(profile.employee_code);
}

/** `<login 6>-<product 4>` for this person and this product, or undefined when they carry no reference (the owner). */
export function staffRefFor(profile: Who | null | undefined, productId: string): string | undefined {
  if (!profile || !isStaffMarked(profile) || !profile.employee_code) return undefined;
  return staffProductRef(profile.employee_code, productId);
}
