import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { redirect } from 'next/navigation';
import { getHomeRouteForUser, getPostSignInRoute } from '@/lib/auth/permissions';
import { readSession } from '@/lib/auth/session';
import { readDeviceKey } from '@/lib/device/lock';
import { getSharedTabletInfo } from '@/lib/device/shared-tablet';
import { cn, safeNextPath } from '@/lib/utils';
import { DOOR_LINK, DoorCard, SignInDoor } from '@/components/sign-in-door';
import { StaffDoorHelp } from '@/components/staff-door-help';
import { LockedNote } from '@/components/locked-note';
import { DeviceBlockedNote } from '@/components/device-notes';
import { parseExitReason } from '@/lib/idle';
import { InstallAppButton } from '@/components/install-app-button';
import { LoginForm } from './login-form';
import { PairTablet } from './pair-tablet';

export const metadata: Metadata = { title: 'Staff sign in' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; locked?: string; expired?: string; device?: string; pair?: string }> }) {
  const { next, locked, expired, device, pair } = await searchParams;
  const { profile, deviceBlocked } = await readSession();
  // A session the device lock refused is ended first. Not when we have just come from there (no loop if sign-out failed).
  if (deviceBlocked && device !== 'blocked') redirect('/auth/device-check');
  if (profile) {
    let target = getPostSignInRoute(profile, next);
    if (profile.role !== 'super_admin' && (target === '/admin' || target.startsWith('/admin/'))) target = getHomeRouteForUser(profile);
    redirect(target);
  }
  // A tablet that is already paired is never offered setup again; one the owner removed (revoked_at) is offered it at once.
  // When the lookup fails the page stays as it is for any other browser.
  const tablet = await getSharedTabletInfo(await readDeviceKey());
  if (tablet?.paired && pair === '1') redirect('/login');

  return (
    <SignInDoor
      title="Staff sign in"
      titleAs={pair === '1' ? 'p' : 'h1'}
      notice={
        <>
          <LockedNote reason={parseExitReason(locked, expired)} />
          {device === 'blocked' ? <DeviceBlockedNote /> : null}
        </>
      }
      below={
        <>
          <StaffDoorHelp />
          <InstallAppButton className="my-1" />
          <Link href="/dealer/login" className={DOOR_LINK}>
            Dealer or partner? Sign in here
          </Link>
          {tablet?.paired ? (
            <p className="max-w-full text-center text-[13px] text-balance text-muted [overflow-wrap:anywhere]">{tablet.label ? `Shared showroom tablet: ${tablet.label}` : 'Shared showroom tablet'}</p>
          ) : pair === '1' ? null : (
            // A phone is never the showroom's shared tablet.
            <Link href="/login?pair=1" className={cn(DOOR_LINK, 'hidden md:inline-flex')}>
              Manager: set up a shared tablet
            </Link>
          )}
        </>
      }
    >
      <DoorCard>{pair === '1' ? <PairTablet /> : <LoginForm next={next ? safeNextPath(next, '') : ''} />}</DoorCard>
    </SignInDoor>
  );
}
