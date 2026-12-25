'use client';

import { startTransition, useActionState, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, Circle, Loader2 } from 'lucide-react';
import { DoorCard } from '@/components/dealer/door';
import { SealCheck } from '@/components/dealer/seal-check';
import { LegalConsent } from '@/components/dealer/terms-agreement';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { PasswordStrengthMeter } from '@/components/ui/password-strength-meter';
import { DeviceHintField } from '@/components/device-hint-field';
import { Alert } from '@/components/ui/card';
import { passwordChecks } from '@/lib/validation/password';
import { cn } from '@/lib/utils';
import { activateDealer, type ActivateState } from '../actions';

const STEP_NAME = { 1: 'Partner Agreement', 2: 'Create password' } as const;

function StepIndicator({ step }: { step: 1 | 2 }) {
  return (
    <div className="mx-auto flex w-full max-w-[15rem] flex-col items-center gap-2">
      <p className="text-[13px] font-semibold text-ink-2" aria-live="polite">
        Step {step} of 2 · {STEP_NAME[step]}
      </p>
      <div aria-hidden className="grid w-full grid-cols-2 gap-1.5">
        <span className="h-0.5 rounded-full bg-primary" />
        <span className="h-0.5 overflow-hidden rounded-full bg-line-strong">
          <span className={cn('block h-full origin-left bg-primary transition-transform duration-500 ease-[var(--ease-arch)] motion-reduce:transition-none', step === 2 ? 'scale-x-100' : 'scale-x-0')} />
        </span>
      </div>
    </div>
  );
}

/**
 * First sign-in after approval, in two calm steps: read and accept the agreement, then choose a password. One action
 * (activateDealer) takes both at the end, and the server proves the phone, the approval and the tick again.
 *
 * `activated`: signing in sets cookies, which re-renders the page for a signed-in dealer. The page then renders this same
 * component in the same place, so the confirmation is shown instead of being swept away.
 */
export function ActivateFlow({ code, firm, documentHash, activated }: { code: string; firm: string; documentHash: string; activated: boolean }) {
  const router = useRouter();
  const [state, action, busy] = useActionState<ActivateState, FormData>(activateDealer, {});
  const [step, setStep] = useState<1 | 2>(1);
  const [accepted, setAccepted] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [typedAfter, setTypedAfter] = useState<ActivateState | null>(null);
  const answer = typedAfter === state ? {} : state;
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const done = activated || state.done === true;
  const checks = passwordChecks(password, confirm);

  const go = (next: 1 | 2) => {
    moved.current = true;
    setStep(next);
  };
  // After a step change or the confirmation, start the reader at the top of what is now shown.
  useEffect(() => {
    if (!moved.current && !done) return;
    window.scrollTo({ top: 0 });
    heading.current?.focus({ preventScroll: true });
  }, [step, done]);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => router.replace('/dealer'), 1600);
    return () => clearTimeout(t);
  }, [done, router]);

  if (done) {
    return (
      <DoorCard>
        <div role="status" className="flex flex-col items-center gap-4 text-center">
          <SealCheck />
          <h1 ref={heading} tabIndex={-1} className="font-display text-[28px] leading-[1.1] sm:text-[32px] text-balance focus:outline-none">
            Account activated
          </h1>
          <p className="text-sm text-muted">Opening your catalogue…</p>
          <Link href="/dealer" className="inline-flex min-h-11 items-center rounded-field px-3 text-sm font-semibold text-primary underline underline-offset-4">
            Continue
          </Link>
        </div>
      </DoorCard>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <StepIndicator step={step} />
      {step === 1 ? (
        <div key="agreement" className="stagger-in">
          <LegalConsent firm={firm} partnerId={code} accepted={accepted} onAcceptedChange={setAccepted} returnLabel="Return to activation" headingRef={heading}>
            <Button size="lg" disabled={!accepted} onClick={() => go(2)}>
              Accept &amp; continue
            </Button>
          </LegalConsent>
        </div>
      ) : (
        <DoorCard className="mx-auto w-full max-w-[26rem]">
          {/* Submitted by hand so a refused password does not clear the fields. */}
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              startTransition(() => action(data));
            }}
          >
            <input type="hidden" name="code" value={code} />
            <input type="hidden" name="accept" value={accepted ? 'on' : ''} />
            <input type="hidden" name="documentHash" value={documentHash} />
            <DeviceHintField />
            {/* Password managers file the new password under this name. */}
            <input type="text" name="username" autoComplete="username" value={code} readOnly hidden />
            <div className="flex flex-col items-center gap-2.5 text-center">
              <h1 ref={heading} tabIndex={-1} className="font-display text-[28px] leading-[1.1] sm:text-[32px] text-balance focus:outline-none">
                Secure your account
              </h1>
              <p className="rounded-full border border-line bg-tint/60 px-4 py-1.5 text-sm text-muted">
                Partner ID{' '}
                <span className="ml-1 font-semibold text-ink tabular-nums" translate="no">
                  {code}
                </span>
              </p>
            </div>
            <div className="flex flex-col">
              <Field label="Password" error={answer.field === 'password' ? answer.error : undefined}>
                <PasswordInput
                  name="password"
                  autoComplete="new-password"
                  required
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setTypedAfter(state);
                  }}
                  revealed={revealed}
                  onRevealedChange={setRevealed}
                  className="h-12 text-base"
                />
              </Field>
              <PasswordStrengthMeter value={password} minLength={10} hideHint={Boolean(answer.field === 'password' && answer.error)} />
            </div>
            <Field label="Confirm password" error={answer.field === 'confirm' ? answer.error : undefined}>
              <PasswordInput
                name="confirm"
                autoComplete="new-password"
                required
                value={confirm}
                onChange={(e) => {
                  setConfirm(e.target.value);
                  setTypedAfter(state);
                }}
                revealed={revealed}
                onRevealedChange={setRevealed}
                className="h-12 text-base"
              />
            </Field>
            <ul id="password-rules" className="flex flex-col gap-1.5">
              {checks.map((c) => (
                <li key={c.label} className={cn('flex items-center gap-2 text-[13px] transition-colors', c.met ? 'font-medium text-ok' : 'text-muted')}>
                  {c.met ? <Check className="icon-strong size-4 shrink-0" aria-hidden /> : <Circle className="size-4 shrink-0 scale-50" aria-hidden />}
                  {c.label}
                  <span className="sr-only">{c.met ? ' (done)' : ' (not yet)'}</span>
                </li>
              ))}
            </ul>
            {answer.error && answer.field !== 'password' && answer.field !== 'confirm' ? <Alert tone="error">{answer.error}</Alert> : null}
            <Button type="submit" size="lg" aria-describedby="password-rules" disabled={busy || checks.some((c) => !c.met)}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Activate access
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => go(1)}>
              Back to the agreement
            </Button>
          </form>
        </DoorCard>
      )}
    </div>
  );
}
