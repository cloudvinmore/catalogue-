import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getHomeRouteForUser, getPostSignInRoute } from '@/lib/auth/permissions';
import { readSession } from '@/lib/auth/session';
import { staffDoorInstead } from '@/lib/auth/portal';
import { readDeviceKey } from '@/lib/device/lock';
import { sharedTabletState } from '@/lib/device/shared-tablet';
import { safeNextPath } from '@/lib/utils';
import { DoorFrame } from '@/components/door-frame';
import { LockedNote } from '@/components/locked-note';
import { DeviceBlockedNote } from '@/components/device-notes';
import { parseExitReason } from '@/lib/idle';
import { InstallAppButton } from '@/components/install-app-button';
import { OwnerLoginForm } from './owner-login-form';

export const metadata: Metadata = { title: 'Sign in', robots: { index: false, follow: false } };

/**
 * Owner-only door. Public on purpose (middleware matches /owner/login exactly) but unlisted: no page, layout, redirect or
 * error message in the app points here. The server refuses every non-owner account with the generic sign-in error.
 */
export default async function OwnerLoginPage({ searchParams }: { searchParams: Promise<{ next?: string; locked?: string; expired?: string; device?: string }> }) {
  const query = await searchParams;
  const { next, locked, expired, device } = query;
  // A shared showroom tablet never renders this door (middleware redirects first; checked again here).
  if (await sharedTabletState(await readDeviceKey())) redirect(staffDoorInstead((name) => query[name]));
  const { profile, deviceBlocked } = await readSession();
  if (deviceBlocked && device !== 'blocked') redirect('/auth/device-check');
  if (profile) redirect(profile.role === 'super_admin' ? getPostSignInRoute(profile, next) : getHomeRouteForUser(profile));

  return (
    <main className="relative flex min-h-dvh flex-col bg-paper">
      <DoorFrame tone="brass" />
      <div className="relative mx-auto flex w-full max-w-[25rem] flex-1 flex-col justify-center px-6 py-14">
        <div className="mb-10 flex flex-col items-center gap-4 text-center">
          <p className="door-in font-wordmark pl-[0.2em] text-[34px] leading-none md:text-[40px]">INDFURN</p>
          <p className="door-in micro text-muted" style={{ '--d': '120ms' } as React.CSSProperties}>
            Owner sign in
          </p>
        </div>
        <LockedNote reason={parseExitReason(locked, expired)} />
        {device === 'blocked' ? <DeviceBlockedNote owner /> : null}
        <div className="door-in rounded-gallery border border-line/70 bg-surface p-6 shadow-float sm:p-7" style={{ '--d': '200ms' } as React.CSSProperties}>
          <OwnerLoginForm next={next ? safeNextPath(next, '') : ''} />
        </div>
        {/* Installs the "INDFURN Owner" app (this page links the owner manifest): its icon opens this door, not the staff one. */}
        <InstallAppButton label="Install Owner App" iosLabel="Add Owner App to Home Screen" className="mt-6" />
      </div>
    </main>
  );
}
