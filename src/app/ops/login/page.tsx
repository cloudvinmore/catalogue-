import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getHomeRouteForUser, getPostSignInRoute } from '@/lib/auth/permissions';
import { readSession } from '@/lib/auth/session';
import { safeNextPath } from '@/lib/utils';
import { DoorFrame } from '@/components/door-frame';
import { LockedNote } from '@/components/locked-note';
import { DeviceBlockedNote, IOS_INSTALL_NOTE } from '@/components/device-notes';
import { parseExitReason } from '@/lib/idle';
import { InstallAppButton } from '@/components/install-app-button';
import { LoginForm } from '@/app/login/login-form';

export const metadata: Metadata = { title: 'Team sign in' };

/**
 * The INDFURN Team door (045): the staff door's form and rules (same action, lookup, passkeys and device lock) under the Team
 * app's name and icon. Anyone who signs in here still lands on their own role's home.
 */
export default async function OpsLoginPage({ searchParams }: { searchParams: Promise<{ next?: string; locked?: string; expired?: string; device?: string }> }) {
  const { next, locked, expired, device } = await searchParams;
  const { profile, deviceBlocked } = await readSession();
  // A session the device lock refused is ended first. Not when we have just come from there (no loop if sign-out failed).
  if (deviceBlocked && device !== 'blocked') redirect('/auth/device-check');
  if (profile) {
    let target = getPostSignInRoute(profile, next);
    if (profile.role !== 'super_admin' && (target === '/admin' || target.startsWith('/admin/'))) target = getHomeRouteForUser(profile);
    redirect(target);
  }

  return (
    <main className="relative flex min-h-dvh flex-col bg-paper">
      <DoorFrame />
      <div className="relative mx-auto flex w-full max-w-[25rem] flex-1 flex-col justify-center px-6 py-14">
        <div className="mb-10 flex flex-col items-center gap-4 text-center">
          <h1 className="door-in flex flex-col items-center gap-3">
            <span className="font-wordmark pl-[0.2em] text-[34px] leading-none md:text-[40px]" translate="no">
              INDFURN
            </span>
            <span className="font-display text-2xl leading-none font-medium text-ink-2">Team</span>
          </h1>
          <p className="door-in micro text-muted" style={{ '--d': '120ms' } as React.CSSProperties}>
            Warehouse, delivery and service
          </p>
        </div>
        <LockedNote reason={parseExitReason(locked, expired)} />
        {device === 'blocked' ? <DeviceBlockedNote resetBy="the owner" /> : null}
        <div className="door-in rounded-gallery border border-line/70 bg-surface p-6 shadow-float sm:p-7" style={{ '--d': '200ms' } as React.CSSProperties}>
          <LoginForm next={next ? safeNextPath(next, '') : ''} />
        </div>
        <p className="mt-4 text-center text-xs text-muted">Forgot your password? Contact your manager to reset it.</p>
        <p className="mt-1.5 text-center text-xs text-pretty text-muted">{IOS_INSTALL_NOTE}</p>
      </div>
      <div className="relative flex flex-col items-center px-6 pb-8">
        <InstallAppButton />
      </div>
    </main>
  );
}
