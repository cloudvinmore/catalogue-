import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getHomeRouteForUser } from '@/lib/auth/permissions';
import { getSessionProfile } from '@/lib/auth/session';
import { safeNextPath } from '@/lib/utils';
import { OwnerLoginForm } from './owner-login-form';

export const metadata: Metadata = { title: 'Sign in', robots: { index: false, follow: false } };

/**
 * Owner-only door. Public on purpose (middleware matches /owner/login exactly) but unlisted: no page, layout, redirect or
 * error message in the app points here. The server refuses every non-owner account with the generic sign-in error.
 */
export default async function OwnerLoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const profile = await getSessionProfile();
  if (profile) redirect(profile.role === 'super_admin' ? safeNextPath(next, getHomeRouteForUser(profile)) : getHomeRouteForUser(profile));

  return (
    <main className="flex min-h-dvh flex-col bg-paper">
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-5 py-10">
        <div className="mb-8">
          <p className="text-3xl font-bold tracking-tight">INDFURN</p>
          <p className="mt-1 text-muted">Owner sign in</p>
        </div>
        <div className="rounded-3xl border border-line bg-white p-6 shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
          <OwnerLoginForm next={next ? safeNextPath(next, '') : ''} />
        </div>
      </div>
    </main>
  );
}
