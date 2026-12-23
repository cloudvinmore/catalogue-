import { CARD_TOKEN_RE, EMPLOYEE_CODE_RE, normalizeEmployeeCode } from '@/lib/auth/employee';
import { parsePortal, roleAllowedInPortal } from '@/lib/auth/portal';
import { isInternalRole } from '@/lib/auth/roles';

export type StaffCardLookupRow = {
  profile_id: string | null;
  status: string;
};

export type StaffProfileLookupRow = {
  id: string;
  employee_code: string | null;
  full_name: string;
  designation: string | null;
  department: string | null;
  avatar_path: string | null;
  role: string;
  is_active: boolean;
  approval_status: string;
};

export type EmployeeLookupDeps = {
  findCardByToken: (token: string) => Promise<StaffCardLookupRow | null>;
  findProfileById: (profileId: string) => Promise<StaffProfileLookupRow | null>;
  findProfileByCode: (employeeCode: string) => Promise<StaffProfileLookupRow | null>;
  hasPasskey: (profileId: string) => Promise<boolean>;
  signAvatar: (avatarPath: string | null) => Promise<string | null>;
};

export type EmployeeLookupInput = {
  employee_code?: string;
  cardToken?: string;
  portal?: string;
};

export type EmployeeLookupResult =
  | { found: false }
  | {
      found: true;
      employee_code: string;
      first_name: string;
      hasPasskey: boolean;
      designation?: string | null;
      department?: string | null;
      avatarUrl?: string | null;
    };

/**
 * Shared pre-login lookup logic for `/api/auth/employee-lookup` (handles both `/login` with `portal: 'staff'` and
 * `/ops/login` with `portal: 'ops'`).
 *
 * When resolving a scanned `cardToken`:
 * - Authoritatively checks `public.staff_cards` (`status = 'ACTIVE'` and non-null `profile_id`), NOT `profiles.id_card_token`
 *   alone, so a PAUSED or REVOKED card from `/admin/cards` is immediately rejected with the identical `{ found: false }`.
 * - Resolves the linked profile by `id` so renamed `employee_code` values and reassigned/restored tokens always map to the
 *   current active profile's current `employee_code`.
 * - Never resolves the owner (`super_admin`) from a card link.
 */
export async function resolveEmployeeLookup(
  input: EmployeeLookupInput,
  deps: EmployeeLookupDeps,
): Promise<EmployeeLookupResult> {
  const portal = parsePortal(input.portal);
  const rawToken = input.cardToken?.trim().toLowerCase();

  let profile: StaffProfileLookupRow | null = null;
  if (rawToken !== undefined) {
    if (!CARD_TOKEN_RE.test(rawToken)) return { found: false };
    const card = await deps.findCardByToken(rawToken);
    if (!card || card.status !== 'ACTIVE' || !card.profile_id) return { found: false };
    profile = await deps.findProfileById(card.profile_id);
  } else {
    const typed = normalizeEmployeeCode(input.employee_code ?? '');
    if (!EMPLOYEE_CODE_RE.test(typed)) return { found: false };
    profile = await deps.findProfileByCode(typed);
  }

  if (
    !profile ||
    !profile.employee_code ||
    !isInternalRole(profile.role) ||
    !profile.is_active ||
    profile.approval_status !== 'APPROVED' ||
    !roleAllowedInPortal(portal, profile.role) ||
    (rawToken !== undefined && profile.role === 'super_admin')
  ) {
    return { found: false };
  }

  const hasPasskey = await deps.hasPasskey(profile.id);
  return {
    found: true,
    employee_code: profile.employee_code,
    first_name: String(profile.full_name).split(/\s+/)[0],
    hasPasskey,
    // Not for a typed ID: the staff roster must not be listable job by job from outside (SEC-05).
    ...(rawToken !== undefined
      ? {
          designation: profile.designation,
          department: profile.department,
          avatarUrl: await deps.signAvatar(profile.avatar_path),
        }
      : {}),
  };
}
