import type { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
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
    .select('id, employee_code, full_name, phone, designation, department, organisation, doj, blood_group, emergency_phone, role, is_active, approval_status, created_at, manager_id, permissions')
    .in('role', INTERNAL_ROLES)
    .order('employee_code');

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">Staff</h1>
        <p className="text-sm text-muted">Managers, their teams and what each person can use. Staff sign in with their ID card or employee ID plus their own password; the code only fills in the ID.</p>
      </div>
      <EmployeesView employees={(data ?? []) as EmployeeRow[]} currentUserId={me.id} />
    </div>
  );
}
