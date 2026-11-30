import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getHomeRouteForUser } from '@/lib/auth/permissions';
import { getSessionProfile } from '@/lib/auth/session';
import { safeNextPath } from '@/lib/utils';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Staff sign in' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const profile = await getSessionProfile();
  if (profile) redirect(safeNextPath(next, getHomeRouteForUser(profile)));

  return (
    <main className="flex min-h-dvh flex-col bg-paper">
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-5 py-10">
        <div className="mb-8">
          <p className="text-3xl font-bold tracking-tight">INDFURN</p>
          <p className="mt-1 text-muted">Showroom catalogue for staff</p>
        </div>
        <div className="rounded-3xl border border-line bg-white p-6 shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
          <LoginForm next={next ? safeNextPath(next, '') : ''} />
        </div>
      </div>
      <p className="pb-6 text-center text-xs text-muted">For INDFURN staff only. Dealers sign in at the dealer portal.</p>
    </main>
  );
}
