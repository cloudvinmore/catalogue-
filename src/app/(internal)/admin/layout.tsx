import { requireRole } from '@/lib/auth/session';
import { AdminNav } from './admin-nav';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireRole(['super_admin']);
  return (
    <div className="flex flex-col gap-5">
      <AdminNav />
      {children}
    </div>
  );
}
