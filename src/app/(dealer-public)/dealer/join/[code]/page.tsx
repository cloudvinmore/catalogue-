import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { readSession } from '@/lib/auth/session';
import { isDealerRole } from '@/lib/auth/roles';
import { buttonVariants } from '@/components/ui/button';
import { DealerDoor } from '@/components/dealer/door';
import { IosSetup } from '@/components/dealer/ios-setup';
import { RegisterForm } from '@/components/dealer/register-form';
import { INVITE_PROBLEM, peekInvite, registeredOnThisPhone } from '@/lib/dealer/registration';
import { INVITE_CODE_LENGTH, normalizeInviteValue } from '@/lib/dealer/shared';

export const metadata: Metadata = { title: 'Partner invitation', referrer: 'no-referrer' };

const EYEBROW = 'Private partner invitation';

function Notice({ title, children, signIn = true }: { title: string; children: React.ReactNode; signIn?: boolean }) {
  return (
    <div className="flex flex-col gap-4 text-center">
      <h1 className="font-display text-[28px] leading-[1.1] sm:text-[32px] text-balance">{title}</h1>
      <p className="text-sm text-pretty text-ink-2">{children}</p>
      {signIn ? (
        <Link href="/dealer/login" className={buttonVariants({ variant: 'outline', size: 'lg' })}>
          Go to sign in
        </Link>
      ) : null}
    </div>
  );
}

export default async function DealerJoinPage({ params }: { params: Promise<{ code: string }> }) {
  const { code: raw } = await params;
  const { profile } = await readSession();
  if (profile && isDealerRole(profile.role)) redirect('/dealer');
  if (profile) {
    return (
      <DealerDoor eyebrow={EYEBROW}>
        <Notice title="This invitation is for your partner" signIn={false}>
          You are signed in on this device. Please share the link for your partner to open on their own phone.
        </Notice>
      </DealerDoor>
    );
  }

  const code = normalizeInviteValue(raw, INVITE_CODE_LENGTH);
  const invite = code ? await peekInvite(code) : ({ state: 'invalid' } as const);
  const open = code && invite.state === 'open' ? invite : null;
  const registered = code && invite.state === 'used' ? await registeredOnThisPhone(code) : null;

  // One tree for every state of the invite: see RegisterForm.
  return (
    <DealerDoor eyebrow={EYEBROW} footer={open && code ? <IosSetup code={code} /> : null}>
      <RegisterForm
        code={code ?? ''}
        kind={open?.kind ?? 'OWNER'}
        firm={open?.firm ?? ''}
        name={open?.name ?? ''}
        registered={registered}
        closed={open ? null : <Notice title="Invitation not available">{INVITE_PROBLEM[invite.state === 'open' ? 'invalid' : invite.state]}</Notice>}
      />
    </DealerDoor>
  );
}
