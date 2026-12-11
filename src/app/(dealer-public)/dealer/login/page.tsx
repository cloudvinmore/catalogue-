import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ShieldAlert } from 'lucide-react';
import { readSession } from '@/lib/auth/session';
import { getHomeRouteForUser } from '@/lib/auth/permissions';
import { IOS_INSTALL_NOTE } from '@/components/device-notes';
import { ForgetEnquiry } from '@/components/dealer/forget-enquiry';
import { DealerDoor } from '@/components/dealer/door';
import { DealerLoginForm } from './login-form';

export const metadata: Metadata = { title: 'Dealer sign in' };

export default async function DealerLoginPage({ searchParams }: { searchParams: Promise<{ device?: string; code?: string; locked?: string }> }) {
  const { device, code, locked } = await searchParams;
  const { profile, deviceBlocked } = await readSession();
  // A session the device lock refused is ended first. Not when we have just come from there (no loop if sign-out failed).
  if (deviceBlocked && device !== 'blocked') redirect('/auth/device-check');
  if (profile) redirect(getHomeRouteForUser(profile));

  return (
    <DealerDoor footer={<p className="mt-4 text-center text-xs text-pretty text-muted">{IOS_INSTALL_NOTE} Forgot your password? Ask your INDFURN salesperson.</p>}>
      {device === 'blocked' ? (
        <div role="alert" className="mb-4 flex items-start gap-2.5 rounded-card border border-gold/40 bg-gold-soft/50 p-3.5 text-sm text-ink">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-gold-ink" aria-hidden />
          <p>You were signed out. Your access or this phone’s registration has changed. Sign in again, or contact your INDFURN salesperson.</p>
        </div>
      ) : null}
      {locked ? (
        <p role="alert" className="mb-4 rounded-card border border-gold/40 bg-gold-soft/50 p-3.5 text-sm text-ink">
          Too many wrong passwords. Sign in to continue.
        </p>
      ) : null}
      <ForgetEnquiry />
      <DealerLoginForm startWithCode={code === '1'} />
    </DealerDoor>
  );
}
