'use client';

import { useActionState, useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { DeviceHintField } from '@/components/device-hint-field';
import { DoorCard } from '@/components/dealer/door';
import { DOOR_LINK } from '@/components/sign-in-door';
import { OnboardingStatus } from '@/components/dealer/onboarding-status';
import { RegisterForm } from '@/components/dealer/register-form';
import { isAutofilledId } from '@/lib/auth/autofill';
import { DEALER_CODE_RE, normalizeEmployeeCode } from '@/lib/auth/employee';
import { EMPTY_PASSWORD, hasPassword } from '@/lib/auth/messages';
import { runSafeAction } from '@/lib/net-action';
import { upperCaseInput } from '@/lib/utils';
import type { InviteKind } from '@/lib/dealer/shared';
import { dealerContinue, dealerSignIn, lookupInvite, type DealerSignInState } from '../actions';

type View =
  | { at: 'id' }
  | { at: 'password'; code: string }
  | { at: 'waiting'; code: string }
  | { at: 'invite' }
  | { at: 'register'; code: string; kind: InviteKind; firm: string; name: string };

const title = 'text-center font-display text-[28px] leading-[1.1] sm:text-[32px] text-balance';

/**
 * Partner ID first, then the password (or, on the registered phone, the activation screen). "Use an invitation code" is for the
 * installed Home Screen app, which cannot receive the invite link. One card, and one second button under it.
 * A password manager filling the Partner ID goes on by itself, and the password step carries the ID in an off-screen `username`
 * field so the same manager fills and saves the right password.
 */
export function DealerLoginForm({ startWithCode, initialId, notice }: { startWithCode: boolean; initialId: string; notice?: React.ReactNode }) {
  const router = useRouter();
  const [view, setView] = useState<View>(startWithCode ? { at: 'invite' } : { at: 'id' });
  const [value, setValue] = useState(startWithCode ? '' : initialId);
  const [dir, setDir] = useState<'on' | 'back' | null>(null); // null until the first change of step: the door has its own entrance
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [state, formAction, signingIn] = useActionState<DealerSignInState, FormData>(async (prev, form) => {
    const res = await runSafeAction(() => dealerSignIn(prev, form));
    return 'ok' in res ? { error: res.error } : res;
  }, {});

  const [empty, setEmpty] = useState(false); // Sign in was tapped with no password
  const [typedAfter, setTypedAfter] = useState<DealerSignInState | null>(null); // the server's answer goes once they type again
  const passwordRef = useRef<HTMLInputElement>(null);
  const idRef = useRef<HTMLInputElement>(null);
  const leftId = useRef(''); // the ID behind "Change": a browser refilling it must not bounce the person forward again

  const go = (next: View, typed = '') => {
    setDir(next.at === 'id' ? 'back' : 'on');
    setView(next);
    setValue(typed);
    setError(null);
    setEmpty(false);
    setTypedAfter(state);
  };

  function proceed(typed: string) {
    setError(null);
    start(async () => {
      if (view.at === 'invite') {
        const res = await runSafeAction(() => lookupInvite(typed));
        if (!res.ok) return setError(res.error);
        go({ at: 'register', code: res.data.code, kind: res.data.kind, firm: res.data.firm, name: res.data.name });
        return;
      }
      const res = await runSafeAction(() => dealerContinue(typed));
      if (!res.ok) return setError(res.error);
      if (res.data.step === 'activate') return router.push(`/dealer/activate?id=${res.data.code}`);
      go({ at: res.data.step, code: res.data.code });
    });
  }

  useEffect(() => {
    // Filled before hydration, when no input event reached React. A Partner ID from `?id=` waits for Continue.
    const filled = normalizeEmployeeCode(idRef.current?.value ?? '');
    if (view.at === 'id' && filled !== initialId && DEALER_CODE_RE.test(filled)) {
      setValue(filled);
      proceed(filled);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, []);

  const card = () => {
    if (view.at === 'register') {
      return <RegisterForm code={view.code} kind={view.kind} firm={view.firm} name={view.name} onSignIn={() => go({ at: 'id' })} />;
    }

    if (view.at === 'waiting') {
      return (
        <div role="status">
          <OnboardingStatus code={view.code} step={2} title="Approval pending" note="INDFURN is reviewing your registration. You may sign in once it is approved." />
        </div>
      );
    }

    if (view.at === 'password') {
      return (
        <form
          action={formAction}
          noValidate
          onSubmit={(e) => {
            if (hasPassword(e.currentTarget)) return;
            e.preventDefault();
            setEmpty(true);
            passwordRef.current?.focus();
          }}
          className="flex flex-col gap-4"
        >
          <input type="hidden" name="code" value={view.code} />
          <DeviceHintField />
          <div className="flex min-h-11 items-center justify-between gap-2 rounded-full border border-line bg-tint/60 pr-1 pl-4">
            <p className="min-w-0 text-sm text-muted">
              Partner ID <span className="ml-1 font-semibold break-all text-ink tabular-nums">{view.code}</span>
            </p>
            <button
              type="button"
              onClick={() => {
                leftId.current = view.code;
                go({ at: 'id' }, view.code); // kept, so a typing slip is corrected rather than typed again
              }}
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full px-3 text-sm font-semibold text-ink-2 underline underline-offset-4 hover:text-ink"
              aria-label="Change Partner ID"
            >
              Change
            </button>
          </div>
          {/* Off screen, not hidden: Chrome and Safari match and save the password against this ID. The action reads `code`. */}
          <input type="text" name="username" autoComplete="username" readOnly value={view.code} tabIndex={-1} aria-hidden="true" className="sr-only" />
          <Field label="Password" error={empty ? EMPTY_PASSWORD : typedAfter !== state ? state.error : undefined} hint={view.code.includes('-S') ? 'Forgot your password? Ask your firm’s owner to reset it.' : 'Forgot your password? Ask your INDFURN salesperson.'}>
            <PasswordInput
              ref={passwordRef}
              name="password"
              autoComplete="current-password"
              autoFocus
              enterKeyHint="go"
              required
              onChange={() => {
                setEmpty(false);
                setTypedAfter(state);
              }}
              className="h-12 text-base"
            />
          </Field>
          <Button type="submit" size="lg" disabled={signingIn}>
            {signingIn ? <Loader2 className="animate-spin" aria-hidden /> : null} Sign in
          </Button>
        </form>
      );
    }

    const invite = view.at === 'invite';
    return (
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          proceed(value);
        }}
      >
        {invite ? <h2 className={title}>Enter your invitation code</h2> : null}
        <Field label={invite ? 'Invitation code' : 'Partner ID'} error={error ?? undefined} hint={invite ? '10 characters, from your invitation.' : undefined}>
          <Input
            key={view.at}
            ref={invite ? undefined : idRef}
            name={invite ? 'invite' : 'username'}
            autoComplete={invite ? 'off' : 'username'}
            autoCapitalize="characters"
            spellCheck={false}
            placeholder={invite ? 'Enter invitation code' : 'For example DL1001'}
            maxLength={invite ? 24 : 20}
            value={value}
            onChange={(e) => {
              const typed = upperCaseInput(e);
              setValue(typed);
              setError(null);
              const inputType = (e.nativeEvent as Partial<InputEvent>).inputType;
              if (!invite && !busy && typed !== leftId.current && isAutofilledId(value, typed, inputType, DEALER_CODE_RE)) proceed(typed);
            }}
            className="h-12 text-base tracking-wide uppercase tabular-nums placeholder:tracking-normal placeholder:normal-case"
          />
        </Field>
        <Button type="submit" size="lg" disabled={busy || !value.trim()}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Continue
        </Button>
      </form>
    );
  };

  return (
    <div className="flex flex-col items-center gap-3">
      <DoorCard>
        {notice}
        <div key={view.at} className={dir ? 'step-in' : undefined} style={{ '--dx': dir === 'back' ? '-12px' : '12px' } as React.CSSProperties}>
          {card()}
        </div>
      </DoorCard>
      {view.at === 'id' ? (
        <Button variant="outline" size="lg" className="mt-1 w-full bg-surface" onClick={() => go({ at: 'invite' })}>
          Use an invitation code
        </Button>
      ) : view.at === 'password' ? null : (
        <button type="button" onClick={() => go({ at: 'id' })} className={DOOR_LINK}>
          Back to Partner ID
        </button>
      )}
    </div>
  );
}
