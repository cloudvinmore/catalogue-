'use client';

import { useActionState, useRef, useState, useTransition } from 'react';
import { ArrowLeft, Loader2, QrCode, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/form';
import { Alert } from '@/components/ui/card';
import { QrScanner } from '@/components/qr-scanner';
import { EMPLOYEE_CODE_RE, normalizeEmployeeCode, parseEmployeeQr } from '@/lib/auth/employee';
import { signIn, type SignInState } from './actions';

type Greeting = { employee_code: string; first_name: string; designation: string | null };

export function LoginForm({ next }: { next: string }) {
  const [code, setCode] = useState('');
  const [greeting, setGreeting] = useState<Greeting | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [looking, startLookup] = useTransition();
  const [state, formAction, signingIn] = useActionState<SignInState, FormData>(signIn, {});
  const passwordRef = useRef<HTMLInputElement>(null);

  function lookup(raw: string) {
    const value = normalizeEmployeeCode(raw);
    setLookupError(null);
    if (!EMPLOYEE_CODE_RE.test(value)) {
      setLookupError('Enter your employee ID, for example EMP-014.');
      return;
    }
    startLookup(async () => {
      const res = await fetch('/api/auth/employee-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employee_code: value }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 429) return setLookupError(body.error ?? 'Too many attempts. Wait a minute.');
      if (!body.found) return setLookupError(`No active staff account for ${value}. Check the ID or ask the admin.`);
      setCode(value);
      setGreeting(body);
      setTimeout(() => passwordRef.current?.focus(), 50);
    });
  }

  function onScan(text: string) {
    const parsed = parseEmployeeQr(text);
    setScanning(false);
    if (!parsed) return setLookupError('That QR code is not an INDFURN employee ID card.');
    setCode(parsed);
    lookup(parsed);
  }

  if (scanning) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-white/80">Hold your ID card QR inside the frame.</p>
        <QrScanner onResult={onScan} />
        <Button variant="outline" onClick={() => setScanning(false)}>
          <X /> Cancel scan
        </Button>
      </div>
    );
  }

  if (!greeting) {
    return (
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          lookup(code);
        }}
      >
        <Button size="lg" onClick={() => setScanning(true)}>
          <QrCode /> Scan employee ID card
        </Button>
        <div className="flex items-center gap-3 text-xs text-white/50">
          <span className="h-px flex-1 bg-white/20" /> or type it <span className="h-px flex-1 bg-white/20" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="employee_code" className="text-white">
            Employee ID
          </Label>
          <Input
            id="employee_code"
            name="employee_code"
            autoComplete="username"
            autoCapitalize="characters"
            placeholder="EMP-014"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="h-12 text-base uppercase"
          />
        </div>
        {lookupError ? <Alert tone="error">{lookupError}</Alert> : null}
        <Button type="submit" variant="outline" size="lg" disabled={looking || !code.trim()}>
          {looking ? <Loader2 className="animate-spin" /> : null} Continue
        </Button>
      </form>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <div>
        <p className="text-xl font-semibold">Welcome, {greeting.first_name}</p>
        <p className="text-sm text-white/70">
          {greeting.designation ?? 'INDFURN staff'} · {greeting.employee_code}
        </p>
      </div>
      <input type="hidden" name="employee_code" value={greeting.employee_code} />
      <input type="hidden" name="next" value={next} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="password" className="text-white">
          Password
        </Label>
        <Input ref={passwordRef} id="password" name="password" type="password" autoComplete="current-password" required className="h-12 text-base" />
      </div>
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      <Button type="submit" size="lg" disabled={signingIn}>
        {signingIn ? <Loader2 className="animate-spin" /> : null} Sign in
      </Button>
      <Button
        variant="ghost"
        className="text-white hover:bg-white/10"
        onClick={() => {
          setGreeting(null);
          setCode('');
        }}
      >
        <ArrowLeft /> Not you? Use another ID
      </Button>
    </form>
  );
}
