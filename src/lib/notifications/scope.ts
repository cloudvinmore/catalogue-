import { can } from '@/lib/auth/roles';
import { canApproveDealers, canHandleReturnPickup, isOpsDriver, isOpsStaff, type PermissionSet } from '@/lib/auth/permissions';
import type { UserRole } from '@/lib/types';

/*
 * What alerts a staff login can actually receive, in plain words for /account. It mirrors who `lib/notifications/complaints.ts` and
 * the return flow send to; a role with nothing to be told about gets an empty list, never a feature it does not have. Wording only:
 * no price, firm or customer detail. Pure, so the page and a script read the same thing.
 */
type Who = { role: UserRole; department: string | null; permissions: PermissionSet };

export function alertScope(profile: Who): string[] {
  const lines: string[] = [];

  if (isOpsStaff(profile)) {
    const p = profile.permissions;
    if (p.ops_dispatch) lines.push('New dispatch work when a complaint is approved');
    if (p.ops_receiving) lines.push('A return is picked up and ready to check in');
    if (p.ops_warehouse) lines.push('A return is checked in and waits for your confirmation', 'A return is running past its time limit');
    if (p.ops_service) lines.push('New repair and service jobs');
    if (p.ops_accounts) lines.push('A credit note is ready to record');
    // A driver is a Team login with no duty in Warehouse & Logistics (Production and Support never get a pickup assigned).
    if (isOpsDriver(profile) && canHandleReturnPickup(profile)) lines.push('A pickup is assigned to you');
    return lines;
  }

  // Dealer complaints: the firm's salesperson hears about them, the approvers decide them (`can(…, 'complaints')` = manage_customers).
  if (!can(profile, 'complaints')) return lines;
  if (profile.role === 'sales_staff') {
    lines.push('A dealer assigned to you registers a complaint', 'The office decides on one of your dealers’ complaints', 'A credit note is issued on one of your dealers’ complaints');
  }
  if (canApproveDealers(profile)) {
    lines.push('A complaint has been assessed and waits for your decision', 'A dealer with no salesperson registers a complaint');
  }
  if (profile.role === 'super_admin') lines.push('A return is running past its time limit and no one holds the warehouse duty');
  return lines;
}
