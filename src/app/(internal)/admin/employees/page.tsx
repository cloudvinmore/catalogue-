import type { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { withAvatarUrls } from '@/lib/staff-avatars';
import { requireRole } from '@/lib/auth/session';
import { INTERNAL_ROLES, type EmployeeRow } from '@/lib/types';
import { EmployeesView } from './employees-view';

export const metadata: Metadata = { title: 'Staff' };

export default async function EmployeesPage() {
  // Owner only. The /admin layout also admits catalogue editors, so this page checks for itself (middleware does too).
  const me = await requireRole(['super_admin']);
  const supabase = await createClient();
  const { data } = await supabase
    .from('profiles')
    .select('id, employee_code, full_name, phone, designation, department, organisation, doj, blood_group, emergency_phone, role, is_active, approval_status, created_at, manager_id, permissions, id_card_token, avatar_path, show_phone_on_card')
    .in('role', INTERNAL_ROLES)
    .order('employee_code');

  const employees = await withAvatarUrls((data ?? []) as EmployeeRow[]);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">Staff</h1>
        <p className="mt-1.5 text-pretty text-sm text-muted">Managers, their teams and what each person can use. Staff sign in with their ID card or staff ID and their own password.</p>
      </div>
      <EmployeesView employees={employees} currentUserId={me.id} />
    </div>
  );
}
