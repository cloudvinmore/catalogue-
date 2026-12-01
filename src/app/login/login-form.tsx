'use client';

import { useActionState, useEffect, useRef, useState, useTransition } from 'react';
import { ArrowLeft, Fingerprint, Loader2, QrCode, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/form';
import { Alert } from '@/components/ui/card';
import { QrScanner } from '@/components/qr-scanner';
import { EMPLOYEE_CODE_RE, normalizeEmployeeCode, parseStaffIdScan } from '@/lib/auth/employee';
import { safeNextPath } from '@/lib/utils';
import { biometricsAvailable, signInWithBiometrics } from '@/lib/webauthn/client';
import { signIn, type SignInState } from './actions';

type Greeting = { employee_code: string; first_name: string; designation: string | null; hasPasskey: boolean };

/**
 * Staff and manager portal. Scan the ID card (barcode or QR) or type the ID (IN… or VN…), then unlock with Face ID /
 * fingerprint when this person has set it up, otherwise with the password. An ID alone never signs anyone in.
 * There is deliberately no link to the owner door: an owner ID here gets the same "no active account" answer as an unknown one.
 */
export function LoginForm({ next }: { next: string }) {
  const safeNext = safeNextPath(next, '');
  const isProductScan = safeNext.startsWith('/p/') || safeNext.startsWith('/products/');
  const [code, setCode] = useState('');
  const [greeting, setGreeting] = useState<Greeting | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [looking, startLookup] = useTransition();
  const [state, formAction, signingIn] = useActionState<SignInState, FormData>(signIn, {});
  const [bio, setBio] = useState(false); // biometrics usable on this device
  const [showPassword, setShowPassword] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  const [bioError, setBioError] = useState<string | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void biometricsAvailable().then(setBio);
  }, []);

  function lookup(raw: string) {
    const value = normalizeEmployeeCode(raw);
    setLookupError(null);
    if (!EMPLOYEE_CODE_RE.test(value)) {
      setLookupError('Enter your staff ID, for example IN1026 or VN1001.');
      return;
    }
    startLookup(async () => {
      const res = await fetch('/api/auth/employee-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employee_code: value, portal: 'staff' }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 429) return setLookupError(body.error ?? 'Too many attempts. Wait a minute.');
      if (!body.found) return setLookupError(`No active staff account for ${value}. Check the ID or ask the admin.`);
      setCode(value);
      setGreeting(body);
      setShowPassword(!(body.hasPasskey && bio));
      setBioError(null);
      if (!(body.hasPasskey && bio)) setTimeout(() => passwordRef.current?.focus(), 50);
    });
  }

  function onScan(text: string) {
    const parsed = parseStaffIdScan(text);
    setScanning(false);
    if (!parsed) return setLookupError('That code is not an INDFURN staff ID card.');
    setCode(parsed);
    lookup(parsed);
  }

  async function unlock() {
    if (!greeting) return;
    setBioBusy(true);
    setBioError(null);
    const res = await signInWithBiometrics({ portal: 'staff', employeeCode: greeting.employee_code, next: safeNext || undefined });
    if (res.ok) {
      window.location.assign(res.redirect);
      return;
    }
    setBioBusy(false);
    setBioError(res.error);
    setShowPassword(true);
    setTimeout(() => passwordRef.current?.focus(), 50);
  }

  const scanHint = isProductScan ? (
    <p className="rounded-xl border border-line bg-tint/60 px-4 py-2.5 text-[13px] text-ink-2">
      Sign in to open the scanned product.
    </p>
  ) : null;

  if (scanning) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">Hold your ID card so the barcode or the QR code is inside the frame.</p>
        <QrScanner onResult={onScan} mode="id" />
        <Button variant="outline" onClick={() => setScanning(false)}>
          <X /> Cancel scan
        </Button>
      </div>
    );
  }

  if (!greeting) {
    return (
      <div className="flex flex-col gap-5">
        {scanHint}
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            lookup(code);
          }}
        >
          <Button size="lg" onClick={() => setScanning(true)}>
            <QrCode /> Scan ID card
          </Button>
          <div className="flex items-center gap-3 text-xs text-muted">
            <span className="h-px flex-1 bg-line" /> <span className="micro text-muted">or type it</span> <span className="h-px flex-1 bg-line" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="employee_code">Staff ID</Label>
            <Input
              id="employee_code"
              name="employee_code"
              autoComplete="username"
              autoCapitalize="characters"
              placeholder="IN1026"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="h-12 text-base tracking-[0.12em] uppercase tabular-nums"
            />
          </div>
          {lookupError ? <Alert tone="error">{lookupError}</Alert> : null}
          <Button type="submit" variant="outline" size="lg" disabled={looking || !code.trim()}>
            {looking ? <Loader2 className="animate-spin" /> : null} Continue
          </Button>
        </form>
      </div>
    );
  }

  const canUnlock = greeting.hasPasskey && bio;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="font-display text-[32px] leading-tight font-medium tracking-[-0.01em]">Welcome, {greeting.first_name}</p>
        <p className="mt-1 text-sm text-muted">
          {greeting.designation ?? 'INDFURN staff'}, {greeting.employee_code}
        </p>
      </div>

      {canUnlock ? (
        <Button size="lg" onClick={unlock} disabled={bioBusy}>
          {bioBusy ? <Loader2 className="animate-spin" /> : <Fingerprint />} Unlock with Face ID / Fingerprint
        </Button>
      ) : null}
      {bioError ? <Alert tone="error">{bioError}</Alert> : null}

      {showPassword ? (
        <form action={formAction} className="flex flex-col gap-4">
          <input type="hidden" name="employee_code" value={greeting.employee_code} />
          {safeNext ? <input type="hidden" name="next" value={safeNext} /> : null}
          <input type="hidden" name="portal" value="staff" />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="password">Password</Label>
            <Input ref={passwordRef} id="password" name="password" type="password" autoComplete="current-password" required className="h-12 text-base" />
          </div>
          {state.error ? <Alert tone="error">{state.error}</Alert> : null}
          <Button type="submit" size="lg" variant={canUnlock ? 'outline' : 'default'} disabled={signingIn}>
            {signingIn ? <Loader2 className="animate-spin" /> : null} Sign in with password
          </Button>
        </form>
      ) : (
        <Button variant="ghost" onClick={() => setShowPassword(true)}>
          Use password instead
        </Button>
      )}

      <Button
        variant="ghost"
        onClick={() => {
          setGreeting(null);
          setCode('');
          setBioError(null);
        }}
      >
        <ArrowLeft /> Not you? Use another ID
      </Button>
    </div>
  );
}
