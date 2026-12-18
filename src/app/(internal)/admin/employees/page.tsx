import type { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { withAvatarUrls } from '@/lib/staff-avatars';
import { requireRole } from '@/lib/auth/session';
import { getDeviceOverview } from '@/lib/device/owner-reads';
import { deviceSummary } from '@/lib/device/ua';
import { getCardScanSummary } from '@/lib/staff-card-scans';
import { CardScansHeader } from '@/components/staff/card-scans-sheet';
import { INTERNAL_ROLES, RETIRED_ROLES, type EmployeeRow } from '@/lib/types';
import { ScreenshotInspector } from '../dealers/screenshot-inspector';
import { TraceRefCode } from '../dealers/trace-ref';
import { EmployeesView, type StaffDevice } from './employees-view';
import type { RetiredPerson } from './retired-staff';

/** 028 also switched off the managers of these departments. */
const RETIRED_DEPARTMENT = /(warehouse|production|account|security)/i;

export const metadata: Metadata = { title: 'Staff' };

export default async function EmployeesPage() {
  // Owner only. The /admin layout also admits catalogue editors, so this page checks for itself (middleware does too).
  const me = await requireRole(['super_admin']);
  const supabase = await createClient();
  const [{ data }, overview, { data: retiredRows }, scanSummary] = await Promise.all([
    // Private card columns (phone, DOJ, blood group, emergency number, card token, flags) come only through staff_profiles() (034).
    supabase
      .rpc('staff_profiles')
      .select('id, employee_code, full_name, phone, designation, department, organisation, doj, blood_group, emergency_phone, role, is_active, approval_status, created_at, manager_id, permissions, id_card_token, avatar_path, show_phone_on_card, show_emergency_on_card')
      .in('role', INTERNAL_ROLES)
      .order('employee_code'),
    getDeviceOverview(),
    supabase.rpc('staff_profiles').select('id, employee_code, full_name, designation, department, role').in('role', RETIRED_ROLES).order('employee_code'),
    getCardScanSummary(),
  ]);

  const employees = await withAvatarUrls((data ?? []) as EmployeeRow[]);
  const retired: RetiredPerson[] = [
    ...((retiredRows ?? []) as RetiredPerson[]),
    ...employees.filter((e) => e.role === 'manager' && !e.is_active && RETIRED_DEPARTMENT.test(e.department ?? '')).map(({ id, employee_code, full_name, designation, department, role }) => ({ id, employee_code, full_name, designation, department, role })),
  ];
  // Null until migration 029 is in the database: the device controls are then left out.
  const devices: Record<string, StaffDevice> | null = overview
    ? Object.fromEntries(
        employees.map((e) => {
          const bound = overview.devices.find((d) => d.kind === 'personal' && d.profile_id === e.id);
          return [e.id, { summary: bound ? deviceSummary(bound) : null, locked: !overview.unlocked.includes(e.id) }];
        }),
      )
    : null;

  return (
    <div className="flex flex-col gap-4">
      <CardScansHeader
        title="Staff"
        subtitle="Managers, their teams and what each person can use. Staff sign in with their ID card or staff ID and their own password."
        summary={scanSummary}
        scopeLabel="Live scans, contact taps, and revoked ID alerts across all staff."
        extraActions={
          <>
            <TraceRefCode owner />
            <ScreenshotInspector />
          </>
        }
      />
      <EmployeesView employees={employees} retired={retired} currentUserId={me.id} devices={devices} />
    </div>
  );
}
