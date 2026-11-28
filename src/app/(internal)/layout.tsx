import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/lib/auth/session';
import { isInternalRole } from '@/lib/auth/roles';
import { TopBar } from '@/components/top-bar';

export default async function InternalLayout({ children }: { children: React.ReactNode }) {
  const profile = await getSessionProfile();
  if (!profile || !isInternalRole(profile.role)) redirect('/login');

  return (
    <div className="flex min-h-dvh flex-col">
      <TopBar profile={profile} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5">{children}</main>
    </div>
  );
}
