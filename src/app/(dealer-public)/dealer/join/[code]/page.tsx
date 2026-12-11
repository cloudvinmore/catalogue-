import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { readSession } from '@/lib/auth/session';
import { isDealerRole } from '@/lib/auth/roles';
import { buttonVariants } from '@/components/ui/button';
import { DealerDoor } from '@/components/dealer/door';
import { RegisterForm } from '@/components/dealer/register-form';
import { INVITE_PROBLEM, peekInvite, registeredOnThisPhone } from '@/lib/dealer/registration';
import { INVITE_CODE_LENGTH, normalizeInviteValue } from '@/lib/dealer/shared';

export const metadata: Metadata = { title: 'Dealer invite', referrer: 'no-referrer' };

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-4 text-center">
      <h2 className="font-display text-[28px] leading-tight font-medium text-balance">{title}</h2>
      <p className="text-sm text-pretty text-ink-2">{children}</p>
      <Link href="/dealer/login" className={buttonVariants({ variant: 'outline', size: 'lg' })}>
        Go to dealer sign in
      </Link>
    </div>
  );
}

export default async function DealerJoinPage({ params }: { params: Promise<{ code: string }> }) {
  const { code: raw } = await params;
  const { profile } = await readSession();
  if (profile && isDealerRole(profile.role)) redirect('/dealer');
  if (profile) {
    return (
      <DealerDoor>
        <div className="flex flex-col gap-3 text-center">
          <h2 className="font-display text-[28px] leading-tight font-medium">This invite is for the dealer</h2>
          <p className="text-sm text-pretty text-ink-2">You are signed in on this device. Send the link to the dealer and let them open it on their own phone.</p>
        </div>
      </DealerDoor>
    );
  }

  const code = normalizeInviteValue(raw, INVITE_CODE_LENGTH);
  const invite = code ? await peekInvite(code) : ({ state: 'invalid' } as const);
  const open = code && invite.state === 'open' ? invite : null;
  const registered = code && invite.state === 'used' ? await registeredOnThisPhone(code) : null;

  // One tree for every state of the invite: see RegisterForm.
  return (
    <DealerDoor
      footer={
        open && code ? (
          <div className="mt-5 rounded-card border border-line bg-surface p-4 text-sm text-ink-2">
            <p className="text-pretty">
              Using an iPhone or iPad? Add this app to your Home Screen first, open it there, choose “I have an invite code” and enter:
            </p>
            <p className="mt-2 text-center text-lg font-semibold tracking-[0.18em] text-ink tabular-nums select-all" translate="no">
              {code.slice(0, 5)}-{code.slice(5)}
            </p>
          </div>
        ) : null
      }
    >
      <RegisterForm
        code={code ?? ''}
        kind={open?.kind ?? 'OWNER'}
        firm={open?.firm ?? ''}
        name={open?.name ?? ''}
        registered={registered}
        closed={open ? null : <Notice title="Invite not available">{INVITE_PROBLEM[invite.state === 'open' ? 'invalid' : invite.state]}</Notice>}
      />
    </DealerDoor>
  );
}
