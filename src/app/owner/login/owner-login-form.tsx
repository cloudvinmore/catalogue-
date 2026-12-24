'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { Fingerprint, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { DeviceHintField } from '@/components/device-hint-field';
import { Alert } from '@/components/ui/card';
import { normalizeEmployeeCode } from '@/lib/auth/employee';
import { EMPTY_PASSWORD, hasPassword } from '@/lib/auth/messages';
import { runSafeAction } from '@/lib/net-action';
import { biometricsAvailable, biometricsBlockedReason, signInWithBiometrics } from '@/lib/webauthn/client';
import { signIn, type SignInState } from '@/app/login/actions';
import { cn, upperCaseInput } from '@/lib/utils';

/** Owner sign-in: ID + password, or one tap with Face ID / fingerprint. No card scanning and no links to other doors. */
export function OwnerLoginForm({ next }: { next: string }) {
  const [state, formAction, signingIn] = useActionState<SignInState, FormData>(async (prev, form) => {
    const res = await runSafeAction(() => signIn(prev, form));
    return 'ok' in res ? { error: res.error } : res;
  }, {});
  const [typedAfter, setTypedAfter] = useState<SignInState | null>(null);
  /** The box that was empty when Sign in was tapped. */
  const [empty, setEmpty] = useState<'id' | 'password' | null>(null);
  const passwordError = empty === 'password' ? EMPTY_PASSWORD : state.error && typedAfter !== state ? state.error : null;
  const idRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [typed, setTyped] = useState(false);
  // Looks as it does on the other doors until both boxes are filled, but is never disabled: a password manager can fill them unseen.
  const waiting = !code.trim() || !typed;
  const [bio, setBio] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [bioBusy, setBioBusy] = useState(false);
  const [bioError, setBioError] = useState<string | null>(null);

  useEffect(() => {
    void biometricsAvailable().then(setBio);
    setBlocked(biometricsBlockedReason());
  }, []);

  async function unlock() {
    setBioBusy(true);
    setBioError(null);
    // With an ID typed the browser is pointed at that person's device; empty = it offers the passkeys it holds for this site.
    const res = await runSafeAction(() => signInWithBiometrics({ portal: 'owner', employeeCode: code.trim() ? normalizeEmployeeCode(code) : undefined, next: next || undefined }));
    if (res.ok) {
      window.location.assign(res.redirect);
      return;
    }
    setBioBusy(false);
    setBioError(res.error);
  }

  return (
    <div className="flex flex-col gap-5">
      {bio ? (
        <>
          <Button size="lg" onClick={unlock} disabled={bioBusy}>
            {bioBusy ? <Loader2 className="animate-spin" /> : <Fingerprint />} Use Face ID or fingerprint
          </Button>
          {bioError ? <Alert tone="error">{bioError}</Alert> : null}
          <div className="flex items-center gap-3 text-[13px] text-muted">
            <span className="h-px flex-1 bg-line" /> or use your password <span className="h-px flex-1 bg-line" />
          </div>
        </>
      ) : blocked ? (
        <p className="text-sm text-muted">{blocked}</p>
      ) : null}

      <form
        action={formAction}
        noValidate
        onSubmit={(e) => {
          const missing = !idRef.current?.value.trim() ? 'id' : hasPassword(e.currentTarget) ? null : 'password';
          setEmpty(missing);
          if (!missing) return;
          e.preventDefault();
          (missing === 'id' ? idRef : passwordRef).current?.focus();
        }}
        className="flex flex-col gap-4"
      >
        {next ? <input type="hidden" name="next" value={next} /> : null}
        <input type="hidden" name="portal" value="owner" />
        <DeviceHintField />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="employee_code">Owner ID</Label>
          <Input
            ref={idRef}
            id="employee_code"
            name="employee_code"
            autoComplete="username"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="Owner ID"
            value={code}
            onChange={(e) => {
              setCode(upperCaseInput(e));
              setEmpty(null);
            }}
            required
            aria-invalid={empty === 'id' ? true : undefined}
            aria-describedby={empty === 'id' ? 'employee-code-error' : undefined}
            className="h-12 text-base tracking-wide uppercase tabular-nums placeholder:tracking-normal placeholder:normal-case"
          />
          {empty === 'id' ? (
            <p id="employee-code-error" role="alert" className="text-[13px] font-medium text-danger">
              Enter your ID.
            </p>
          ) : null}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="password">Password</Label>
          <PasswordInput
            ref={passwordRef}
            id="password"
            name="password"
            autoComplete="current-password"
            placeholder="Password"
            required
            onChange={(e) => {
              setTyped(e.target.value !== '');
              setTypedAfter(state);
              setEmpty(null);
            }}
            aria-invalid={passwordError ? true : undefined}
            aria-describedby={passwordError ? 'password-error' : undefined}
            className="h-12 text-base"
          />
          {passwordError ? (
            <p id="password-error" role="alert" className="text-[13px] font-medium text-danger">
              {passwordError}
            </p>
          ) : null}
        </div>
        <Button type="submit" size="lg" variant={bio ? 'outline' : 'default'} disabled={signingIn} className={cn(waiting && !bio && 'bg-soft text-muted hover:bg-soft')}>
          {signingIn ? <Loader2 className="animate-spin" /> : null} Sign in
        </Button>
      </form>
    </div>
  );
}
