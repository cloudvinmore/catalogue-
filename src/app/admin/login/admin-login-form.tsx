'use client';

import Link from 'next/link';
import { useActionState, useEffect, useState } from 'react';
import { Fingerprint, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/form';
import { Alert } from '@/components/ui/card';
import { normalizeEmployeeCode } from '@/lib/auth/employee';
import { biometricsAvailable, biometricsBlockedReason, signInWithBiometrics } from '@/lib/webauthn/client';
import { signIn, type SignInState } from '@/app/login/actions';

/** Owner / Admin / Manager sign-in: ID + password, or one tap with Face ID / fingerprint. No card scanning here. */
export function AdminLoginForm({ next }: { next: string }) {
  const [state, formAction, signingIn] = useActionState<SignInState, FormData>(signIn, {});
  const [code, setCode] = useState('');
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
    const res = await signInWithBiometrics({ portal: 'admin', employeeCode: code.trim() ? normalizeEmployeeCode(code) : undefined, next });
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
            {bioBusy ? <Loader2 className="animate-spin" /> : <Fingerprint />} Sign in with Face ID / Fingerprint
          </Button>
          {bioError ? <Alert tone="error">{bioError}</Alert> : null}
          <div className="flex items-center gap-3 text-xs text-muted">
            <span className="h-px flex-1 bg-line" /> or use your password <span className="h-px flex-1 bg-line" />
          </div>
        </>
      ) : blocked ? (
        <p className="text-sm text-muted">{blocked}</p>
      ) : null}

      <form action={formAction} className="flex flex-col gap-4">
        <input type="hidden" name="next" value={next} />
        <input type="hidden" name="portal" value="admin" />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="employee_code">Owner / Admin ID</Label>
          <Input
            id="employee_code"
            name="employee_code"
            autoComplete="username"
            autoCapitalize="characters"
            placeholder="EMP-001"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
            className="h-12 text-base tracking-wide uppercase"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="password">Password</Label>
          <Input id="password" name="password" type="password" autoComplete="current-password" required className="h-12 text-base" />
        </div>
        {state.error ? (
          <Alert tone="error">
            {state.error}{' '}
            {state.wrongPortal === 'staff' ? (
              <Link href="/login" className="font-semibold underline underline-offset-4">
                Go to staff sign in
              </Link>
            ) : null}
          </Alert>
        ) : null}
        <Button type="submit" size="lg" variant={bio ? 'outline' : 'default'} disabled={signingIn}>
          {signingIn ? <Loader2 className="animate-spin" /> : null} Sign in with password
        </Button>
      </form>

      <Link href="/login" className="self-center text-sm text-muted underline-offset-4 hover:text-ink hover:underline">
        Staff sign in
      </Link>
    </div>
  );
}
