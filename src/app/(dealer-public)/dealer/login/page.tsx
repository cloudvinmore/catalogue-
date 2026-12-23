import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ShieldAlert } from 'lucide-react';
import { readSession } from '@/lib/auth/session';
import { getHomeRouteForUser } from '@/lib/auth/permissions';
import { DEALER_CODE_RE, normalizeEmployeeCode } from '@/lib/auth/employee';
import { ForgetEnquiry } from '@/components/dealer/forget-enquiry';
import Link from 'next/link';
import { DOOR_LINK, DoorHelp } from '@/components/sign-in-door';
import { DealerDoor } from '@/components/dealer/door';
import { DealerLoginForm } from './login-form';

export const metadata: Metadata = { title: 'Partner sign in' };

export default async function DealerLoginPage({ searchParams }: { searchParams: Promise<{ device?: string; code?: string; locked?: string; id?: string }> }) {
  const { device, code, locked, id } = await searchParams;
  const { profile, deviceBlocked } = await readSession();
  // A session the device lock refused is ended first. Not when we have just come from there (no loop if sign-out failed).
  if (deviceBlocked && device !== 'blocked') redirect('/auth/device-check');
  if (profile) redirect(getHomeRouteForUser(profile));

  // `?id=` only fills the box in (a Partner ID is not a secret); it signs nobody in.
  const typed = typeof id === 'string' ? normalizeEmployeeCode(id.slice(0, 20)) : '';
  const notice =
    device === 'blocked' ? (
      <div role="alert" className="mb-5 flex items-start gap-2.5 rounded-card border border-gold/40 bg-gold-soft/50 p-3.5 text-sm text-ink">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-gold-ink" aria-hidden />
        <p>You have been signed out because your access or registered phone has changed. Please sign in again or contact your INDFURN salesperson.</p>
      </div>
    ) : locked ? (
      <p role="alert" className="mb-5 rounded-card border border-gold/40 bg-gold-soft/50 p-3.5 text-sm text-ink">
        Too many wrong passwords. Sign in to continue.
      </p>
    ) : null;

  return (
    <DealerDoor
      bare
      title="Partner sign in"
      titleAs="h1"
      footer={
        <>
          <DoorHelp label="Need help? Contact INDFURN">
            <li>Call or message your INDFURN salesperson. Keep your Partner ID ready.</li>
            <li>New dealer? They will send you an invitation code.</li>
          </DoorHelp>
          <Link href="/login" className={DOOR_LINK}>
            INDFURN staff? Sign in here
          </Link>
        </>
      }
    >
      <ForgetEnquiry />
      <DealerLoginForm startWithCode={code === '1'} initialId={DEALER_CODE_RE.test(typed) ? typed : ''} notice={notice} />
    </DealerDoor>
  );
}
