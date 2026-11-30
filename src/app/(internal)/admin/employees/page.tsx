import type { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { getSessionProfile } from '@/lib/auth/session';
import { INTERNAL_ROLES, type EmployeeRow } from '@/lib/types';
import { EmployeesView } from './employees-view';

export const metadata: Metadata = { title: 'Staff' };

export default async function EmployeesPage() {
  const supabase = await createClient();
  const [me, { data }] = await Promise.all([
    getSessionProfile(),
    supabase
      .from('profiles')
      .select('id, employee_code, full_name, phone, designation, department, organisation, doj, blood_group, emergency_phone, role, is_active, approval_status, created_at, manager_id, permissions')
      .in('role', INTERNAL_ROLES)
      .order('employee_code'),
  ]);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-bold">Staff</h1>
        <p className="text-sm text-muted">Managers, their teams and what each person can use. Staff sign in with their ID card or employee ID plus their own password; the code only fills in the ID.</p>
      </div>
      <EmployeesView employees={(data ?? []) as EmployeeRow[]} currentUserId={me?.id ?? ''} />
    </div>
  );
}
