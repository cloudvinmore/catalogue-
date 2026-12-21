import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { redirect } from 'next/navigation';
import { getHomeRouteForUser, getPostSignInRoute } from '@/lib/auth/permissions';
import { readSession } from '@/lib/auth/session';
import { readDeviceKey } from '@/lib/device/lock';
import { getSharedTabletInfo } from '@/lib/device/shared-tablet';
import { safeNextPath } from '@/lib/utils';
import { DoorFrame } from '@/components/door-frame';
import { LockedNote } from '@/components/locked-note';
import { DeviceBlockedNote, IOS_INSTALL_NOTE } from '@/components/device-notes';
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
    <main className="relative flex min-h-dvh flex-col bg-paper">
      <DoorFrame />
      <div className="relative mx-auto flex w-full max-w-[25rem] flex-1 flex-col justify-center px-6 py-14">
        <div className="mb-10 flex flex-col items-center gap-4 text-center">
          <p className="door-in font-wordmark pl-[0.2em] text-[34px] leading-none md:text-[40px]">INDFURN</p>
          <p className="door-in micro text-muted" style={{ '--d': '120ms' } as React.CSSProperties}>
            Showroom catalogue for staff
          </p>
        </div>
        <LockedNote reason={parseExitReason(locked, expired)} />
        {device === 'blocked' ? <DeviceBlockedNote /> : null}
        <div className="door-in rounded-gallery border border-line/70 bg-surface p-6 shadow-float sm:p-7" style={{ '--d': '200ms' } as React.CSSProperties}>
          {pair === '1' ? <PairTablet /> : <LoginForm next={next ? safeNextPath(next, '') : ''} />}
        </div>
        <p className="mt-4 text-center text-xs text-muted">Forgot password? Ask your manager or admin to reset it.</p>
        <p className="mt-1.5 text-center text-xs text-pretty text-muted">{IOS_INSTALL_NOTE}</p>
      </div>
      <div className="relative flex flex-col items-center gap-4 px-6 pb-8">
        <InstallAppButton />
        {tablet?.paired ? (
          <p className="max-w-full text-center text-xs text-balance text-muted [overflow-wrap:anywhere]">
            {tablet.label ? `Shared showroom tablet · ${tablet.label}` : 'Shared showroom tablet'}
          </p>
        ) : pair === '1' ? null : (
          <Link href="/login?pair=1" className="inline-flex min-h-11 items-center px-3 text-xs font-medium text-muted underline underline-offset-4 hover:text-ink">
            Set up as showroom tablet
          </Link>
        )}
        <p className="text-center text-xs text-muted">
          For INDFURN staff only. Dealers sign in at the{' '}
          <Link href="/dealer/login" className="underline underline-offset-4 hover:text-ink">
            dealer portal
          </Link>
          .
        </p>
      </div>
    </main>
  );
}
