import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getHomeRouteForUser, getPostSignInRoute } from '@/lib/auth/permissions';
import { readSession } from '@/lib/auth/session';
import { staffDoorInstead } from '@/lib/auth/portal';
import { readDeviceKey } from '@/lib/device/lock';
import { sharedTabletState } from '@/lib/device/shared-tablet';
import { safeNextPath } from '@/lib/utils';
import { DoorCard, DoorHelp, SignInDoor } from '@/components/sign-in-door';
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
    <SignInDoor
      title="Owner sign in"
      tone="brass"
      notice={
        <>
          <LockedNote reason={parseExitReason(locked, expired)} />
          {device === 'blocked' ? <DeviceBlockedNote owner /> : null}
        </>
      }
      // Installs the owner's own app (this page links the owner manifest): its icon opens this door, not the staff one.
      // The help is deliberately generic: it names no role, no reset route and no other door.
      below={
        <>
          <DoorHelp>
            <li>Check your ID and password, then try again.</li>
            <li>If Face ID or fingerprint does not work, use your password.</li>
            <li>Make sure this phone or computer is online.</li>
          </DoorHelp>
          <InstallAppButton label="Install app" iosLabel="Add to Home Screen" className="mt-1" />
        </>
      }
    >
      <DoorCard>
        <OwnerLoginForm next={next ? safeNextPath(next, '') : ''} />
      </DoorCard>
    </SignInDoor>
  );
}
