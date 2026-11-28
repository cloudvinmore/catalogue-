import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/lib/auth/session';
import { safeNextPath } from '@/lib/utils';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Staff sign in' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const profile = await getSessionProfile();
  if (profile) redirect(safeNextPath(next, '/'));

  return (
    <main className="flex min-h-dvh flex-col bg-ink text-white">
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-5 py-10">
        <div className="mb-8">
          <p className="text-2xl font-bold tracking-tight">
            INDFURN<span className="text-accent">.</span>
          </p>
          <p className="mt-1 text-sm text-white/70">Staff catalogue</p>
        </div>
        <LoginForm next={safeNextPath(next, '/')} />
      </div>
      <p className="pb-6 text-center text-xs text-white/50">Internal use only. Dealers sign in at the dealer portal.</p>
    </main>
  );
}
