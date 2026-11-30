import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { roleAllowedInPortal } from '@/lib/auth/portal';
import { getSessionProfile } from '@/lib/auth/session';
import { safeNextPath } from '@/lib/utils';
import { AdminLoginForm } from './admin-login-form';

export const metadata: Metadata = { title: 'Owner and admin sign in' };

/** Public on purpose (middleware matches this path exactly); every other /admin/* page stays protected. */
export default async function AdminLoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const target = safeNextPath(next, '/admin/products');
  const profile = await getSessionProfile();
  if (profile) redirect(roleAllowedInPortal('admin', profile.role) ? target : '/');

  return (
    <main className="flex min-h-dvh flex-col bg-paper">
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-5 py-10">
        <div className="mb-8">
          <p className="text-3xl font-bold tracking-tight">INDFURN</p>
          <p className="mt-1 text-muted">Owner and admin sign in</p>
        </div>
        <div className="rounded-3xl border border-line bg-white p-6 shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
          <AdminLoginForm next={target} />
        </div>
      </div>
      <p className="pb-6 text-center text-xs text-muted">Full-control access. Floor staff sign in on the staff page.</p>
    </main>
  );
}
