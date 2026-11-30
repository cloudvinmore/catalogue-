import { redirect } from 'next/navigation';
import { canManageTeam } from '@/lib/auth/permissions';
import { requireRole } from '@/lib/auth/session';

/** /team/*: the owner, and managers who hold manage_team. Middleware checks the role too; RLS + the profile trigger guard every write. */
export default async function TeamLayout({ children }: { children: React.ReactNode }) {
  const profile = await requireRole(['super_admin', 'manager']);
  if (!canManageTeam(profile)) redirect('/?denied=1');
  return children;
}
