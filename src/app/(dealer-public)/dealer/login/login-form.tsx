'use client';

import { useActionState, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { RegisterForm } from '@/components/dealer/register-form';
import { upperCaseInput } from '@/lib/utils';
import type { InviteKind } from '@/lib/dealer/shared';
import { dealerContinue, dealerSignIn, lookupInvite, type DealerSignInState } from '../actions';

type View =
  | { at: 'id' }
  | { at: 'password'; code: string }
  | { at: 'waiting'; code: string }
  | { at: 'invite' }
  | { at: 'register'; code: string; kind: InviteKind; firm: string; name: string };

const OFFLINE = { ok: false as const, error: 'No connection. Check the network and try again.' };

/**
 * Dealer ID first, then the password (or, on the registered phone, the activation screen). "I have an invite code" is for the
 * installed Home Screen app, which cannot receive the invite link.
 */
export function DealerLoginForm({ startWithCode }: { startWithCode: boolean }) {
  const router = useRouter();
  const [view, setView] = useState<View>(startWithCode ? { at: 'invite' } : { at: 'id' });
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [state, formAction, signingIn] = useActionState<DealerSignInState, FormData>(dealerSignIn, {});

  const go = (next: View) => {
    setView(next);
    setValue('');
    setError(null);
  };
  const back = (
    <Button variant="ghost" onClick={() => go({ at: 'id' })}>
      <ArrowLeft aria-hidden /> Back to Dealer ID
    </Button>
  );

  if (view.at === 'register') {
    return (
      <div className="flex flex-col gap-4">
        <RegisterForm code={view.code} kind={view.kind} firm={view.firm} name={view.name} />
        {back}
      </div>
    );
  }

  if (view.at === 'waiting') {
    return (
      <div role="status" className="flex flex-col gap-4 text-center">
        <h2 className="font-display text-[28px] leading-tight font-medium">Waiting for approval</h2>
        <p className="text-sm text-pretty text-ink-2">
          {view.code.includes('-S')
            ? `Our INDFURN manager will verify and activate ${view.code}. Try again once they confirm it.`
            : `Access for ${view.code} will be activated after INDFURN office approval. Try again once your salesperson confirms it.`}
        </p>
        {back}
      </div>
    );
  }

  if (view.at === 'password') {
    return (
      <div className="flex flex-col gap-4">
        <form action={formAction} className="flex flex-col gap-4">
          <input type="hidden" name="code" value={view.code} />
          <p className="text-sm text-muted">
            Dealer ID <span className="font-semibold text-ink tabular-nums">{view.code}</span>
          </p>
          <Field label="Password" error={state.error}>
            <PasswordInput name="password" autoComplete="current-password" required className="h-12 text-base" />
          </Field>
          <Button type="submit" size="lg" disabled={signingIn}>
            {signingIn ? <Loader2 className="animate-spin" aria-hidden /> : null} Sign in
          </Button>
        </form>
        {back}
      </div>
    );
  }

  const invite = view.at === 'invite';
  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          start(async () => {
            if (invite) {
              const res = await lookupInvite(value).catch(() => OFFLINE);
              if (!res.ok) return setError(res.error);
              go({ at: 'register', code: res.data.code, kind: res.data.kind, firm: res.data.firm, name: res.data.name });
              return;
            }
            const res = await dealerContinue(value).catch(() => OFFLINE);
            if (!res.ok) return setError(res.error);
            if (res.data.step === 'activate') return router.push(`/dealer/activate?id=${res.data.code}`);
            go({ at: res.data.step, code: res.data.code });
          });
        }}
      >
        <Field label={invite ? 'Invite code' : 'Dealer ID'} error={error ?? undefined} hint={invite ? 'Ten letters and numbers from the invite.' : undefined}>
          <Input
            key={view.at}
            name={invite ? 'invite' : 'username'}
            autoComplete={invite ? 'off' : 'username'}
            autoCapitalize="characters"
            spellCheck={false}
            placeholder={invite ? 'Paste or type the code…' : 'DL1001'}
            maxLength={invite ? 24 : 20}
            value={value}
            onChange={(e) => {
              setValue(upperCaseInput(e));
              setError(null);
            }}
            className="h-12 text-base tracking-wide uppercase tabular-nums"
          />
        </Field>
        <Button type="submit" size="lg" disabled={busy || !value.trim()}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Continue
        </Button>
      </form>
      {invite ? (
        back
      ) : (
        <Button variant="ghost" onClick={() => go({ at: 'invite' })}>
          I have an invite code
        </Button>
      )}
    </div>
  );
}
