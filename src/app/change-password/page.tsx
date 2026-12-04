import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { DoorFrame } from '@/components/door-frame';
import { getHomeRouteForUser } from '@/lib/auth/permissions';
import { getSessionProfile } from '@/lib/auth/session';
import { signOut } from '@/app/login/actions';
import { ChangePasswordForm } from './change-password-form';

export const metadata: Metadata = { title: 'Set your password' };

/** Outside the (internal) group on purpose: that layout sends people here, so it must not wrap this page. */
export default async function ChangePasswordPage() {
  const profile = await getSessionProfile();
  if (!profile) redirect('/login');
  if (!profile.mustChangePassword) redirect(getHomeRouteForUser(profile));

  return (
    <main className="relative flex min-h-dvh flex-col bg-paper">
      <DoorFrame />
      <div className="relative mx-auto flex w-full max-w-[25rem] flex-1 flex-col justify-center px-6 py-14">
        <div className="mb-8 text-center">
          <h1 className="page-title">Set your password</h1>
          <p className="mt-2 text-sm text-muted">{profile.full_name}, you signed in with a temporary password. Choose your own to continue.</p>
        </div>
        <div className="rounded-gallery border border-line/70 bg-surface p-6 shadow-float sm:p-7">
          <ChangePasswordForm username={profile.employee_code ?? ''} />
        </div>
        <form action={signOut} className="mt-4 flex justify-center">
          <button type="submit" className="inline-flex min-h-11 items-center px-4 text-sm font-medium text-muted underline-offset-4 hover:text-ink hover:underline">
            Sign out
          </button>
        </form>
      </div>
    </main>
  );
}
