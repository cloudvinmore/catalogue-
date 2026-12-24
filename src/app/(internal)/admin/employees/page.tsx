import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { CARD_ALERT_SEEN } from '@/lib/card-alert-seen';
import { createClient } from '@/lib/supabase/server';
import { withAvatarUrls } from '@/lib/staff-avatars';
import { requireRole } from '@/lib/auth/session';
import { getDeviceOverview } from '@/lib/device/owner-reads';
import { shortDay } from '@/lib/device/ua';
import { getCardScanSummary } from '@/lib/staff-card-scans';
import { INTERNAL_ROLES, RETIRED_ROLES, type EmployeeRow } from '@/lib/types';
import { EmployeesView, type StaffDevice } from './employees-view';
import type { RetiredPerson } from './retired-staff';

/** 028 also switched off the managers of these departments. */
const RETIRED_DEPARTMENT = /(warehouse|production|account|security)/i;

export const metadata: Metadata = { title: 'Staff' };

/** The cookie holds the scan time the owner has looked at. */
const sameMoment = (seen: string | undefined, latest: string | null | undefined) => Boolean(seen && latest && seen === latest);

export default async function EmployeesPage({ searchParams }: { searchParams: Promise<{ scans?: string; add?: string }> }) {
  // Owner only. The /admin layout also admits catalogue editors, so this page checks for itself (middleware does too).
  const me = await requireRole(['super_admin']);
  const [{ scans, add }, jar] = await Promise.all([searchParams, cookies()]);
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
          return [
            e.id,
            {
              uaSummary: bound?.ua_summary ?? null,
              meta: bound ? [`registered ${shortDay(bound.bound_at)}`, bound.last_seen_at ? `last used ${shortDay(bound.last_seen_at)}` : null].filter(Boolean).join(', ') : null,
              locked: !overview.unlocked.includes(e.id),
            },
          ];
        }),
      )
    : null;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 pb-24 lg:pb-10">
      <EmployeesView
        employees={employees}
        retired={retired}
        currentUserId={me.id}
        devices={devices}
        scanSummary={scanSummary}
        cardAlertSeen={sameMoment(jar.get(CARD_ALERT_SEEN)?.value, scanSummary?.latest_revoked_at)}
        openScans={scans === 'cancelled'}
        openAdd={add === '1'}
      />
    </div>
  );
}
