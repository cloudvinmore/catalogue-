import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getHomeRouteForUser, getPostSignInRoute } from '@/lib/auth/permissions';
import { readSession } from '@/lib/auth/session';
import { safeNextPath } from '@/lib/utils';
import Link from '@/components/app-link';
import { DOOR_LINK, DoorCard, SignInDoor } from '@/components/sign-in-door';
import { StaffDoorHelp } from '@/components/staff-door-help';
import { LockedNote } from '@/components/locked-note';
import { DeviceBlockedNote } from '@/components/device-notes';
import { parseExitReason } from '@/lib/idle';
import { InstallAppButton } from '@/components/install-app-button';
import { LoginForm } from '@/app/login/login-form';

export const metadata: Metadata = { title: 'Operations sign in' };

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
    <SignInDoor
      title="Operations team"
      note="Warehouse, delivery and service"
      notice={
        <>
          <LockedNote reason={parseExitReason(locked, expired)} />
          {device === 'blocked' ? <DeviceBlockedNote resetBy="the owner" /> : null}
        </>
      }
      below={
        <>
          <StaffDoorHelp />
          <InstallAppButton className="my-1" />
          <Link href="/login" className={DOOR_LINK}>
            Showroom staff? Sign in here
          </Link>
        </>
      }
    >
      <DoorCard>
        <LoginForm next={next ? safeNextPath(next, '') : ''} portal="ops" />
      </DoorCard>
    </SignInDoor>
  );
}
